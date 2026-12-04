package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// userRouteAllows runs the access check of the user route registered as
// pattern, the one the server runs before the handler.
func userRouteAllows(t *testing.T, srv *Server, pattern string, claims *Claims, targetID uint) bool {
	t.Helper()
	for _, route := range srv.registerUserRoutes() {
		if route.routeMethod != pattern {
			continue
		}
		require.NotNil(t, route.resolver, "%s has no access check", pattern)
		req := httptest.NewRequest(http.MethodPost, "/", nil)
		req.SetPathValue("id", strconv.Itoa(int(targetID)))
		req = req.WithContext(context.WithValue(req.Context(), ClaimsKey, claims))
		return route.resolver(srv.Db, req)
	}
	t.Fatalf("no route %s", pattern)
	return false
}

// A facility admin can manage residents and admins at their own facility,
// but no one at another facility, and no one who can see more than they can.
func TestSingleUserActionsStayWithinReach(t *testing.T) {
	srv := newTestingServer()
	north := createTestFacility(t, srv, "North")
	south := createTestFacility(t, srv, "South")
	caller := createTestUser(t, srv, "northadmin", models.FacilityAdmin, north)
	claims := &Claims{UserID: caller.ID, Role: models.FacilityAdmin, FacilityID: north}

	targets := map[string]*models.User{
		"resident here":         createTestUser(t, srv, "northres", models.Student, north),
		"resident elsewhere":    createTestUser(t, srv, "southres", models.Student, south),
		"admin here":            createTestUser(t, srv, "northadmin2", models.FacilityAdmin, north),
		"admin elsewhere":       createTestUser(t, srv, "southadmin", models.FacilityAdmin, south),
		"system admin here":     createTestUser(t, srv, "root", models.SystemAdmin, north),
		"department admin here": createTestUser(t, srv, "deptadmin", models.DepartmentAdmin, north),
	}
	allowed := map[string]bool{"resident here": true, "admin here": true}

	routes := []string{
		"POST /api/users/{id}/student-password",
		"DELETE /api/users/{id}",
		"POST /api/users/{id}/deactivate",
		"PATCH /api/users/{id}",
	}
	for _, route := range routes {
		for name, target := range targets {
			t.Run(route+"/"+name, func(t *testing.T) {
				assert.Equal(t, allowed[name], userRouteAllows(t, srv, route, claims, target.ID))
			})
		}
	}
}

// createAdminLocation adds an A location, such as a central office.
func createAdminLocation(t *testing.T, srv *Server, name string) uint {
	t.Helper()
	id := createTestFacility(t, srv, name)
	require.NoError(t, srv.Db.Model(&models.Facility{}).Where("id = ?", id).Update("location_type", models.AdminLocation).Error)
	return id
}

func TestSeesAllFacilities(t *testing.T) {
	tests := []struct {
		role     models.UserRole
		location models.LocationType
		want     bool
	}{
		{models.SystemAdmin, models.Institution, true},
		{models.SystemAdmin, models.AdminLocation, true},
		{models.DepartmentAdmin, models.Institution, true},
		{models.FacilityAdmin, models.Institution, false},
		{models.FacilityAdmin, models.AdminLocation, true},
		{models.Student, models.Institution, false},
		{models.Student, models.AdminLocation, false},
	}
	for _, tt := range tests {
		t.Run(string(tt.role)+"/"+string(tt.location), func(t *testing.T) {
			claims := &Claims{Role: tt.role, LocationType: tt.location}
			assert.Equal(t, tt.want, claims.canSwitchFacility())
		})
	}
}

// An admin at an A location reaches admins and residents at every facility,
// but not system admins, and admins at an institution can't reach them.
func TestAdminLocationAdminsReachEveryFacility(t *testing.T) {
	srv := newTestingServer()
	north := createTestFacility(t, srv, "North")
	office := createAdminLocation(t, srv, "Central Office")
	officeAdmin := createTestUser(t, srv, "officeadmin", models.FacilityAdmin, office)
	northAdmin := createTestUser(t, srv, "northadmin", models.FacilityAdmin, north)
	callers := map[string]*Claims{
		"office admin": {UserID: officeAdmin.ID, Role: models.FacilityAdmin, FacilityID: office, LocationType: models.AdminLocation},
		"north admin":  {UserID: northAdmin.ID, Role: models.FacilityAdmin, FacilityID: north, LocationType: models.Institution},
	}
	targets := map[string]*models.User{
		"north resident":       createTestUser(t, srv, "northres", models.Student, north),
		"north admin":          createTestUser(t, srv, "northadmin2", models.FacilityAdmin, north),
		"another office admin": createTestUser(t, srv, "officeadmin2", models.FacilityAdmin, office),
		"system admin":         createTestUser(t, srv, "root", models.SystemAdmin, north),
	}
	allowed := map[string]map[string]bool{
		"office admin": {"north resident": true, "north admin": true, "another office admin": true},
		"north admin":  {"north resident": true, "north admin": true},
	}
	for callerName, claims := range callers {
		for name, target := range targets {
			t.Run(callerName+"/"+name, func(t *testing.T) {
				assert.Equal(t, allowed[callerName][name], userRouteAllows(t, srv, "PATCH /api/users/{id}", claims, target.ID))
			})
		}
	}
}

// The server, not the role the page asks for, decides which admins a list
// shows.
func TestAdminListFollowsReach(t *testing.T) {
	srv := newTestingServer()
	srv.register(srv.registerUserRoutes)
	north := createTestFacility(t, srv, "North")
	south := createTestFacility(t, srv, "South")
	office := createAdminLocation(t, srv, "Central Office")
	root := createTestUser(t, srv, "root", models.SystemAdmin, north)
	northAdmin := createTestUser(t, srv, "northadmin", models.FacilityAdmin, north)
	southAdmin := createTestUser(t, srv, "southadmin", models.FacilityAdmin, south)
	officeAdmin := createTestUser(t, srv, "officeadmin", models.FacilityAdmin, office)
	// The testing database starts with its own system admin; only these count.
	ours := map[uint]bool{root.ID: true, northAdmin.ID: true, southAdmin.ID: true, officeAdmin.ID: true}

	tests := []struct {
		name   string
		claims Claims
		role   models.UserRole
		want   []uint
	}{
		{"a system admin sees every admin", Claims{UserID: root.ID, Role: models.SystemAdmin, FacilityID: north}, models.SystemAdmin,
			[]uint{root.ID, northAdmin.ID, southAdmin.ID, officeAdmin.ID}},
		{"an office admin sees every admin but system admins", Claims{UserID: officeAdmin.ID, Role: models.FacilityAdmin, FacilityID: office, LocationType: models.AdminLocation}, models.FacilityAdmin,
			[]uint{northAdmin.ID, southAdmin.ID, officeAdmin.ID}},
		{"a facility admin sees their facility's admins", Claims{UserID: northAdmin.ID, Role: models.FacilityAdmin, FacilityID: north, LocationType: models.Institution}, models.FacilityAdmin,
			[]uint{northAdmin.ID}},
		{"a facility admin asking for system admins still sees only theirs", Claims{UserID: northAdmin.ID, Role: models.FacilityAdmin, FacilityID: north, LocationType: models.Institution}, models.SystemAdmin,
			[]uint{northAdmin.ID}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			srv.Mux.ServeHTTP(rec, requestAs(t, "/api/users?per_page=50&role="+string(tt.role), tt.claims))
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			var resp models.PaginatedResource[models.User]
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
			got := make([]uint, 0, len(resp.Data))
			for _, u := range resp.Data {
				if ours[u.ID] {
					got = append(got, u.ID)
				}
			}
			assert.ElementsMatch(t, tt.want, got)
		})
	}
}

// An A location holds staff, so residents can't be created at one or moved
// to one.
func TestResidentsBelongToInstitutions(t *testing.T) {
	srv := newTestingServer()
	srv.register(srv.registerUserRoutes)
	north := createTestFacility(t, srv, "North")
	south := createTestFacility(t, srv, "South")
	office := createAdminLocation(t, srv, "Central Office")
	officeAdmin := createTestUser(t, srv, "officeadmin", models.FacilityAdmin, office)
	claims := Claims{UserID: officeAdmin.ID, Role: models.FacilityAdmin, FacilityID: office, LocationType: models.AdminLocation}
	resident := createTestUser(t, srv, "northres", models.Student, north)
	edited := func(facility uint) map[string]any {
		return map[string]any{"username": resident.Username, "name_first": resident.NameFirst, "name_last": resident.NameLast,
			"role": models.Student, "facility_id": facility, "doc_id": "3001"}
	}

	newResident := func(username, docID string, facility uint) map[string]any {
		return map[string]any{"user": map[string]any{
			"username": username, "name_first": "Pat", "name_last": "Lee", "role": models.Student, "facility_id": facility, "doc_id": docID,
		}}
	}
	tests := []struct {
		name   string
		method string
		path   string
		body   any
		want   int
	}{
		{"create at an institution", http.MethodPost, "/api/users", newResident("resnorth", "2001", north), http.StatusCreated},
		{"create at an A location", http.MethodPost, "/api/users", newResident("resoffice", "2002", office), http.StatusBadRequest},
		{"bulk create at an institution", http.MethodPost, "/api/users/bulk/create?facility_id=" + strconv.Itoa(int(north)),
			[]models.ValidatedUserRow{{RowNumber: 1, FirstName: "Sam", LastName: "Ray", ResidentID: "1001", Username: "samnorth"}}, http.StatusOK},
		{"bulk create at an A location", http.MethodPost, "/api/users/bulk/create?facility_id=" + strconv.Itoa(int(office)),
			[]models.ValidatedUserRow{{RowNumber: 1, FirstName: "Sam", LastName: "Ray", ResidentID: "1002", Username: "samoffice"}}, http.StatusBadRequest},
		{"edit onto an institution", http.MethodPatch, "/api/users/" + strconv.Itoa(int(resident.ID)), edited(south), http.StatusOK},
		{"edit onto an A location", http.MethodPatch, "/api/users/" + strconv.Itoa(int(resident.ID)), edited(office), http.StatusBadRequest},
		{"transfer to an A location", http.MethodPatch, "/api/users/resident-transfer",
			map[string]int{"user_id": int(resident.ID), "trans_facility_id": int(office), "curr_facility_id": int(north)}, http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			body, err := json.Marshal(tt.body)
			require.NoError(t, err)
			rec := httptest.NewRecorder()
			srv.Mux.ServeHTTP(rec, featureControlRequest(t, tt.method, tt.path, string(body), claims))
			assert.Equal(t, tt.want, rec.Code, rec.Body.String())
		})
	}
}
