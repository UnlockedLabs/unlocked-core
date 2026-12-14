package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	ory "github.com/ory/kratos-client-go"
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

// A facility admin's reach is the residents and admins at their own facility:
// no one at another facility, and no one who can see more than they can. Only
// Central Office admins act on admin accounts; see
// TestOnlyCentralOfficeManagesAdmins.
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

// Dashboards give an admin at an institution their own facility, whatever they
// ask for; admins who see every facility get the one they ask for, or all.
func TestResolveFacilityFilter(t *testing.T) {
	institution := &Claims{Role: models.FacilityAdmin, FacilityID: 2, LocationType: models.Institution}
	office := &Claims{Role: models.FacilityAdmin, FacilityID: 1, LocationType: models.AdminLocation}
	own := uint(2)
	five := uint(5)
	tests := []struct {
		name     string
		claims   *Claims
		facility string
		want     *uint
	}{
		{"an institution's admin asking for nothing", institution, "", &own},
		{"an institution's admin asking for another facility", institution, "5", &own},
		{"an institution's admin asking for all", institution, "all", &own},
		{"an office admin asking for a facility", office, "5", &five},
		{"an office admin asking for all", office, "all", nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := resolveFacilityFilter(tt.claims, tt.facility, tt.claims.FacilityID)
			require.NoError(t, err)
			assert.Equal(t, tt.want, got)
		})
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
// shows. Institution admins get no list at all.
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
		{"an office admin asking for system admins still sees only theirs", Claims{UserID: officeAdmin.ID, Role: models.FacilityAdmin, FacilityID: office, LocationType: models.AdminLocation}, models.SystemAdmin,
			[]uint{northAdmin.ID, southAdmin.ID, officeAdmin.ID}},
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
	t.Run("a facility admin gets no list", func(t *testing.T) {
		rec := httptest.NewRecorder()
		srv.Mux.ServeHTTP(rec, requestAs(t, "/api/users?per_page=50&role=facility_admin",
			Claims{UserID: northAdmin.ID, Role: models.FacilityAdmin, FacilityID: north, LocationType: models.Institution}))
		requireCentralOfficeOnly(t, rec)
	})
}

// An A location holds staff, so residents can't be created at one or moved
// to one.
func TestResidentsBelongToInstitutions(t *testing.T) {
	srv := newTestingServer()
	srv.register(srv.registerUserRoutes)
	north := createTestFacility(t, srv, "North")
	office := createAdminLocation(t, srv, "Central Office")
	officeAdmin := createTestUser(t, srv, "officeadmin", models.FacilityAdmin, office)
	claims := Claims{UserID: officeAdmin.ID, Role: models.FacilityAdmin, FacilityID: office, LocationType: models.AdminLocation}
	resident := createTestUser(t, srv, "northres", models.Student, north)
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

// createGroupWith adds a group with these grants, as root, and puts members
// in it.
func createGroupWith(t *testing.T, srv *Server, root *models.User, name string, grants map[permissions.Screen]permissions.Grant, members ...*models.User) uint {
	t.Helper()
	group, err := srv.Db.CreatePermissionGroup(root.ID, name, nil)
	require.NoError(t, err)
	for screen, grant := range grants {
		require.NoError(t, srv.Db.AddGroupScreen(root.ID, group.ID, screen, grant))
	}
	for _, m := range members {
		current, err := srv.Db.UserPermissionGroups(m.ID)
		require.NoError(t, err)
		ids := []uint{group.ID}
		for _, g := range current {
			if g.Member {
				ids = append(ids, g.ID)
			}
		}
		require.NoError(t, srv.Db.SetUserPermissionGroups(root.ID, m.ID, ids))
	}
	return group.ID
}

// enforcedClaims are user's claims with every screen's permissions switched
// on, so only their groups' grants let them through.
func enforcedClaims(t *testing.T, srv *Server, user *models.User) Claims {
	t.Helper()
	stored, err := srv.Db.GetUserByID(user.ID)
	require.NoError(t, err)
	grants, _, err := srv.userPermissions(stored)
	require.NoError(t, err)
	return Claims{UserID: user.ID, Username: user.Username, Role: user.Role, FacilityID: user.FacilityID,
		LocationType: stored.Facility.LocationType, Permissions: grants, EnforcedScreens: permissions.All}
}

// adminsWorld has Central Office admins with different grants on the Admins
// screen, an institution's admin with the same grants as editor, the admins
// and resident they act on at North, and a group with more access than the
// Admins screen alone.
type adminsWorld struct {
	srv                                     *Server
	root                                    *models.User
	north, south, office                    uint
	none, viewer, editor, northEditor       *models.User
	target, target2, boss, resident         *models.User
	viewersGroup, editorsGroup, coordsGroup uint
	// residentViewer can view residents and their profiles, residentStaff
	// can do everything with them. Neither is on the Admins screen.
	residentViewer, residentStaff *models.User
}

func seedAdminsWorld(t *testing.T) adminsWorld {
	t.Helper()
	srv := newTestingServer()
	fakeKratos(t, srv, http.StatusCreated)
	srv.register(srv.registerUserRoutes)
	srv.register(srv.registerPermissionRoutes)
	w := adminsWorld{srv: srv}
	w.north = createTestFacility(t, srv, "North")
	w.south = createTestFacility(t, srv, "South")
	w.office = createAdminLocation(t, srv, "Central Office")
	admin := func(name string, facility uint) *models.User {
		return createTestUser(t, srv, name, models.FacilityAdmin, facility)
	}
	w.none, w.viewer, w.editor = admin("noneadmin", w.office), admin("vieweradmin", w.office), admin("editoradmin", w.office)
	w.northEditor = admin("northeditor", w.north)
	w.target, w.target2, w.boss = admin("targetadmin", w.north), admin("targetadmin2", w.north), admin("bossadmin", w.north)
	w.resident = createTestUser(t, srv, "northres", models.Student, w.north)
	full := permissions.Grant{Add: true, Edit: true, Delete: true}
	root := createTestUser(t, srv, "groupmaker", models.SystemAdmin, w.north)
	w.root = root
	w.viewersGroup = createGroupWith(t, srv, root, "Admin Viewers", map[permissions.Screen]permissions.Grant{permissions.SecurityUsers: {}}, w.viewer, w.target, w.target2)
	w.editorsGroup = createGroupWith(t, srv, root, "Admin Editors", map[permissions.Screen]permissions.Grant{permissions.SecurityUsers: full}, w.editor, w.northEditor)
	w.coordsGroup = createGroupWith(t, srv, root, "Coordinators", map[permissions.Screen]permissions.Grant{permissions.Programs: full, permissions.SecurityUsers: {}}, w.boss)
	w.residentViewer, w.residentStaff = admin("resviewer", w.north), admin("resstaff", w.north)
	createGroupWith(t, srv, root, "Resident Viewers", map[permissions.Screen]permissions.Grant{permissions.Residents: {}, permissions.ResidentProfile: {}}, w.residentViewer)
	createGroupWith(t, srv, root, "Resident Staff", map[permissions.Screen]permissions.Grant{permissions.Residents: full, permissions.ResidentProfile: full}, w.residentStaff)
	return w
}

func (w adminsWorld) send(t *testing.T, by *models.User, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()
	b, err := json.Marshal(body)
	require.NoError(t, err)
	rec := httptest.NewRecorder()
	w.srv.Mux.ServeHTTP(rec, featureControlRequest(t, method, path, string(b), enforcedClaims(t, w.srv, by)))
	return rec
}

// requireRefused checks the Admins screen refused the request, naming what
// was missing when it was a missing permission.
func requireRefused(t *testing.T, rec *httptest.ResponseRecorder, action permissions.Action) {
	t.Helper()
	requireRefusedOn(t, rec, permissions.SecurityUsers, action)
}

// requireRefusedOn checks screen refused the request, naming what was
// missing when it was a missing permission.
func requireRefusedOn(t *testing.T, rec *httptest.ResponseRecorder, screen permissions.Screen, action permissions.Action) {
	t.Helper()
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	if action == "" {
		return
	}
	var body struct {
		Data permissionDenied `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, permissionDenied{Screen: screen, Action: action}, body.Data)
}

// requirePassed checks the request got past every access check. Some handlers
// then need Kratos or Programs, which tests don't have.
func requirePassed(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	require.NotContains(t, []int{http.StatusUnauthorized, http.StatusForbidden}, rec.Code, rec.Body.String())
}

// Admin accounts are managed on the Admins screen: viewing needs View,
// changing or resetting a password Edit, and deactivating or deleting Delete.
// Residents aren't on that screen, and an admin can still change their own
// name.
func TestAdminsScreenGovernsAdminAccounts(t *testing.T) {
	w := seedAdminsWorld(t)
	user := func(u *models.User) string { return "/api/users/" + strconv.Itoa(int(u.ID)) }
	rename := map[string]any{"name_first": "Changed"}
	tests := []struct {
		name    string
		by      *models.User
		method  string
		path    string
		body    any
		refused permissions.Action
	}{
		{"no grant lists admins", w.none, http.MethodGet, "/api/users?role=facility_admin", nil, permissions.View},
		{"View lists admins", w.viewer, http.MethodGet, "/api/users?role=facility_admin", nil, ""},
		{"no Admins grant lists residents", w.residentStaff, http.MethodGet, "/api/users?role=student", nil, ""},
		{"no grant lists users without a role", w.none, http.MethodGet, "/api/users", nil, permissions.View},
		{"no grant lists users with an unknown role", w.none, http.MethodGet, "/api/users?role=anyone", nil, permissions.View},
		{"no grant edits an admin", w.none, http.MethodPatch, user(w.target), rename, permissions.Edit},
		{"View edits an admin", w.viewer, http.MethodPatch, user(w.target), rename, permissions.Edit},
		{"Edit edits an admin", w.editor, http.MethodPatch, user(w.target), rename, ""},
		{"no Admins grant edits a resident", w.residentStaff, http.MethodPatch, user(w.resident), map[string]any{"name_first": "Changed", "doc_id": "R9"}, ""},
		{"no grant edits themself", w.none, http.MethodPatch, user(w.none), rename, ""},
		{"View resets an admin's password", w.viewer, http.MethodPost, user(w.target) + "/student-password", nil, permissions.Edit},
		{"Edit resets an admin's password", w.editor, http.MethodPost, user(w.target) + "/student-password", nil, ""},
		{"no Admins grant resets a resident's password", w.residentStaff, http.MethodPost, user(w.resident) + "/student-password", nil, ""},
		{"View deactivates an admin", w.viewer, http.MethodPost, user(w.target) + "/deactivate", nil, permissions.Delete},
		{"Delete deactivates an admin", w.editor, http.MethodPost, user(w.target2) + "/deactivate", nil, ""},
		{"View deletes an admin", w.viewer, http.MethodDelete, user(w.target), nil, permissions.Delete},
		{"no grant views an admin", w.none, http.MethodGet, user(w.target), nil, permissions.View},
		{"View views an admin", w.viewer, http.MethodGet, user(w.target), nil, ""},
		{"no grant views themself", w.none, http.MethodGet, user(w.none), nil, ""},
		{"no grant reads an admin's account history", w.none, http.MethodGet, user(w.target) + "/account-history", nil, permissions.View},
		{"View reads an admin's account history", w.viewer, http.MethodGet, user(w.target) + "/account-history", nil, ""},
		{"no grant reads their own account history", w.none, http.MethodGet, user(w.none) + "/account-history", nil, ""},
		{"no Admins grant reads a resident's account history", w.residentStaff, http.MethodGet, user(w.resident) + "/account-history", nil, ""},
		{"no grant reads an admin's notes", w.none, http.MethodGet, user(w.target) + "/notes", nil, permissions.View},
		{"View reads an admin's notes", w.viewer, http.MethodGet, user(w.target) + "/notes", nil, ""},
		{"no Admins grant reads a resident's notes", w.residentStaff, http.MethodGet, user(w.resident) + "/notes", nil, ""},
		{"no grant lists an admin's groups", w.none, http.MethodGet, user(w.target) + "/permission-groups", nil, permissions.View},
		{"View lists an admin's groups", w.viewer, http.MethodGet, user(w.target) + "/permission-groups", nil, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := w.send(t, tt.by, tt.method, tt.path, tt.body)
			if tt.refused != "" {
				requireRefused(t, rec, tt.refused)
				return
			}
			requirePassed(t, rec)
		})
	}
}

// Residents are managed on the Residents screen and looked at on the
// Resident Profile screen. Admins aren't on either.
func TestResidentScreensGovernResidents(t *testing.T) {
	w := seedAdminsWorld(t)
	w.srv.register(w.srv.registerDashboardRoutes)
	res := func(name string) *models.User { return createTestUser(t, w.srv, name, models.Student, w.north) }
	toDeactivate, toDelete := res("deactivateme"), res("deleteme")
	user := func(u *models.User) string { return "/api/users/" + strconv.Itoa(int(u.ID)) }
	newResident := func(username, docID string) map[string]any {
		return map[string]any{"user": map[string]any{
			"username": username, "name_first": "Pat", "name_last": "Lee", "role": models.Student, "facility_id": w.north, "doc_id": docID,
		}}
	}
	edit := map[string]any{"name_first": "Changed", "doc_id": "R9"}
	transfer := map[string]int{"user_id": int(w.resident.ID), "trans_facility_id": int(w.south), "curr_facility_id": int(w.north)}
	verify := fmt.Sprintf("/api/users/resident-verify?user_id=%d&facility_id=%d&doc_id=x", w.resident.ID, w.south)
	bulkRows := []models.ValidatedUserRow{{RowNumber: 1, FirstName: "Sam", LastName: "Ray", ResidentID: "1001", Username: "samnorth"}}
	bulkCreate := "/api/users/bulk/create?facility_id=" + strconv.Itoa(int(w.north))
	ids := map[string]any{"user_ids": []uint{w.resident.ID}}
	note := map[string]string{"note": "Doing well"}
	exporter := createTestUser(t, w.srv, "exporter", models.FacilityAdmin, w.north)
	createGroupWith(t, w.srv, w.root, "Exporters", map[permissions.Screen]permissions.Grant{permissions.Reports: {}}, exporter)
	const residents, profile = permissions.Residents, permissions.ResidentProfile
	tests := []struct {
		name    string
		by      *models.User
		method  string
		path    string
		body    any
		screen  permissions.Screen
		refused permissions.Action
	}{
		{"no grant lists residents", w.none, http.MethodGet, "/api/users?role=student", nil, residents, permissions.View},
		{"View lists residents", w.residentViewer, http.MethodGet, "/api/users?role=student", nil, "", ""},
		{"Reports lists residents for exports", exporter, http.MethodGet, "/api/users?role=student&search=a", nil, "", ""},
		{"no grant reads resident stats", w.none, http.MethodGet, "/api/users/stats", nil, residents, permissions.View},
		{"View reads resident stats", w.residentViewer, http.MethodGet, "/api/users/stats", nil, "", ""},
		{"Residents doesn't list unmapped residents", w.residentStaff, http.MethodGet, "/api/users?include=only_unmapped&provider_id=1", nil, permissions.LearningPlatforms, permissions.View},
		{"View adds a resident", w.residentViewer, http.MethodPost, "/api/users", newResident("resview", "2001"), residents, permissions.Add},
		{"Add adds a resident", w.residentStaff, http.MethodPost, "/api/users", newResident("resstaff1", "2002"), "", ""},
		{"View bulk uploads", w.residentViewer, http.MethodPost, "/api/users/bulk/upload", nil, residents, permissions.Add},
		{"View bulk creates", w.residentViewer, http.MethodPost, bulkCreate, bulkRows, residents, permissions.Add},
		{"Add bulk creates", w.residentStaff, http.MethodPost, bulkCreate, bulkRows, "", ""},
		{"View edits a resident", w.residentViewer, http.MethodPatch, user(w.resident), edit, residents, permissions.Edit},
		{"Edit edits a resident", w.residentStaff, http.MethodPatch, user(w.resident), edit, "", ""},
		{"View resets a resident's password", w.residentViewer, http.MethodPost, user(w.resident) + "/student-password", nil, residents, permissions.Edit},
		{"Edit resets a resident's password", w.residentStaff, http.MethodPost, user(w.resident) + "/student-password", nil, "", ""},
		{"View checks a transfer", w.residentViewer, http.MethodGet, verify, nil, residents, permissions.Edit},
		{"Edit checks a transfer", w.residentStaff, http.MethodGet, verify, nil, "", ""},
		{"no Residents grant transfers a resident", w.editor, http.MethodPatch, "/api/users/resident-transfer", transfer, residents, permissions.Edit},
		{"View deactivates a resident", w.residentViewer, http.MethodPost, user(toDeactivate) + "/deactivate", nil, residents, permissions.Delete},
		{"Delete deactivates a resident", w.residentStaff, http.MethodPost, user(toDeactivate) + "/deactivate", nil, "", ""},
		{"View bulk deactivates residents", w.residentViewer, http.MethodPost, "/api/users/bulk/deactivate", ids, residents, permissions.Delete},
		{"View deletes a resident", w.residentViewer, http.MethodDelete, user(toDelete), nil, residents, permissions.Delete},
		{"Delete deletes a resident", w.residentStaff, http.MethodDelete, user(toDelete), nil, "", ""},
		{"no grant views a resident", w.none, http.MethodGet, user(w.resident), nil, profile, permissions.View},
		{"View views a resident", w.residentViewer, http.MethodGet, user(w.resident), nil, "", ""},
		{"no grant opens a resident's profile", w.none, http.MethodGet, user(w.resident) + "/profile", nil, profile, permissions.View},
		{"no grant reads a resident's notes", w.none, http.MethodGet, user(w.resident) + "/notes", nil, profile, permissions.View},
		{"View reads a resident's notes", w.residentViewer, http.MethodGet, user(w.resident) + "/notes", nil, "", ""},
		{"View adds a note", w.residentViewer, http.MethodPost, user(w.resident) + "/notes", note, profile, permissions.Add},
		{"Add adds a note", w.residentStaff, http.MethodPost, user(w.resident) + "/notes", note, "", ""},
		{"Resident Profile adds a note to an admin", w.residentStaff, http.MethodPost, user(w.target) + "/notes", note, permissions.SecurityUsers, permissions.Edit},
		{"no grant reads a resident's account history", w.none, http.MethodGet, user(w.resident) + "/account-history", nil, profile, permissions.View},
		{"View reads a resident's account history", w.residentViewer, http.MethodGet, user(w.resident) + "/account-history", nil, "", ""},
		{"no grant gets a resident's usage report", w.none, http.MethodGet, user(w.resident) + "/usage-report", nil, profile, permissions.View},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := w.send(t, tt.by, tt.method, tt.path, tt.body)
			if tt.refused != "" {
				requireRefusedOn(t, rec, tt.screen, tt.refused)
				return
			}
			requirePassed(t, rec)
		})
	}
	t.Run("Reports lets an admin list residents only when their groups give it", func(t *testing.T) {
		// Residents on, Reports off: Reports would let anyone through.
		claims := enforcedClaims(t, w.srv, w.none)
		claims.EnforcedScreens = []permissions.Screen{permissions.Residents}
		rec := httptest.NewRecorder()
		w.srv.Mux.ServeHTTP(rec, featureControlRequest(t, http.MethodGet, "/api/users?role=student", "", claims))
		requireRefusedOn(t, rec, permissions.Residents, permissions.View)
	})
	t.Run("bulk reset and delete skip residents without the grant", func(t *testing.T) {
		for _, path := range []string{"/api/users/bulk/reset-password", "/api/users/bulk/delete"} {
			rec := w.send(t, w.residentViewer, http.MethodPost, path, ids)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Body.String(), `"reason":"not authorized to`, path)
		}
		_, err := w.srv.Db.GetUserByID(w.resident.ID)
		require.NoError(t, err, "not deleted")
	})
}

// An admin's groups don't put them out of reach: Edit and Delete on the
// Admins screen change, deactivate and delete an admin with more access than
// the caller. Their password can't be reset, though: the caller sees the
// temporary password, so could sign in with that access. Giving or taking
// away a group still needs its access.
func TestAdminsWithMoreAccess(t *testing.T) {
	w := seedAdminsWorld(t)
	boss2 := createTestUser(t, w.srv, "bossadmin2", models.FacilityAdmin, w.north)
	createGroupWith(t, w.srv, w.root, "Program Leads", map[permissions.Screen]permissions.Grant{permissions.Programs: {Add: true, Edit: true, Delete: true}}, boss2)
	user := func(u *models.User) string { return "/api/users/" + strconv.Itoa(int(u.ID)) }
	t.Run("their password isn't reset", func(t *testing.T) {
		rec := w.send(t, w.editor, http.MethodPost, user(w.boss)+"/student-password", nil)
		requireRefused(t, rec, "")
		assert.Contains(t, rec.Body.String(), "access you don't have")
	})
	t.Run("a system admin resets it", func(t *testing.T) {
		requirePassed(t, w.send(t, w.root, http.MethodPost, user(w.boss)+"/student-password", nil))
	})
	for _, rt := range []struct {
		method, path string
		body         any
	}{
		{http.MethodPatch, user(w.boss), map[string]any{"name_first": "Changed"}},
		{http.MethodPut, user(w.boss) + "/permission-groups", map[string]any{"group_ids": []uint{w.coordsGroup, w.editorsGroup}}},
		{http.MethodPost, user(w.boss) + "/deactivate", nil},
		{http.MethodDelete, user(boss2), nil},
	} {
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			requirePassed(t, w.send(t, w.editor, rt.method, rt.path, rt.body))
		})
	}
	t.Run("a group the caller doesn't hold stays", func(t *testing.T) {
		requireRefused(t, w.send(t, w.editor, http.MethodPut, user(w.boss)+"/permission-groups", map[string]any{"group_ids": []uint{w.editorsGroup}}), "")
	})
	t.Run("bulk reset skips them", func(t *testing.T) {
		rec := w.send(t, w.editor, http.MethodPost, "/api/users/bulk/reset-password", map[string]any{"user_ids": []uint{w.boss.ID}})
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.Contains(t, rec.Body.String(), `"reason":"not authorized to reset password for this user"`)
	})
	t.Run("bulk delete includes them", func(t *testing.T) {
		rec := w.send(t, w.editor, http.MethodPost, "/api/users/bulk/delete", map[string]any{"user_ids": []uint{w.boss.ID}})
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		assert.NotContains(t, rec.Body.String(), `"reason":"not authorized to`)
	})
}

// requireCentralOfficeOnly checks the request was refused because the caller
// isn't at Central Office.
func requireCentralOfficeOnly(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "Only Central Office admins can use user management")
}

// User management belongs to Central Office: an admin at an institution
// can't act on admin accounts, groups or screens, whatever their groups give.
// They still manage residents and change their own name.
func TestOnlyCentralOfficeManagesAdmins(t *testing.T) {
	w := seedAdminsWorld(t)
	full := permissions.Grant{Add: true, Edit: true, Delete: true}
	manager := createTestUser(t, w.srv, "northmanager", models.FacilityAdmin, w.north)
	createGroupWith(t, w.srv, w.root, "North Managers", map[permissions.Screen]permissions.Grant{
		permissions.SecurityUsers: full, permissions.SecurityGroups: full,
		permissions.SecurityGroupPermissions: full, permissions.SecurityScreens: full,
		permissions.Residents: full, permissions.ResidentProfile: full,
	}, manager)
	user := func(u *models.User) string { return "/api/users/" + strconv.Itoa(int(u.ID)) }
	group := "/api/permission-groups/" + strconv.Itoa(int(w.viewersGroup))
	tests := []struct {
		name         string
		method, path string
		body         any
	}{
		{"lists admins", http.MethodGet, "/api/users?role=facility_admin", nil},
		{"views an admin", http.MethodGet, user(w.target), nil},
		{"edits an admin", http.MethodPatch, user(w.target), map[string]any{"name_first": "Changed"}},
		{"resets an admin's password", http.MethodPost, user(w.target) + "/student-password", nil},
		{"deactivates an admin", http.MethodPost, user(w.target) + "/deactivate", nil},
		{"deletes an admin", http.MethodDelete, user(w.target), nil},
		{"reads an admin's account history", http.MethodGet, user(w.target) + "/account-history", nil},
		{"reads an admin's notes", http.MethodGet, user(w.target) + "/notes", nil},
		{"adds a note to an admin", http.MethodPost, user(w.target) + "/notes", map[string]string{"note": "Hi"}},
		{"lists an admin's groups", http.MethodGet, user(w.target) + "/permission-groups", nil},
		{"sets an admin's groups", http.MethodPut, user(w.target) + "/permission-groups", map[string]any{"group_ids": []uint{w.viewersGroup}}},
		{"lists groups", http.MethodGet, "/api/permission-groups", nil},
		{"adds a group", http.MethodPost, "/api/permission-groups", permissionGroupRequest{Name: "Mine"}},
		{"views a group", http.MethodGet, group, nil},
		{"lists a group's screens", http.MethodGet, group + "/screens", nil},
		{"lists screens", http.MethodGet, "/api/permission-screens", nil},
		{"renames a screen", http.MethodPatch, "/api/permission-screens/programs", map[string]any{"title": "Programs"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			requireCentralOfficeOnly(t, w.send(t, manager, tt.method, tt.path, tt.body))
		})
	}
	t.Run("bulk reset and delete skip admins", func(t *testing.T) {
		for _, path := range []string{"/api/users/bulk/reset-password", "/api/users/bulk/delete"} {
			rec := w.send(t, manager, http.MethodPost, path, map[string]any{"user_ids": []uint{w.target.ID}})
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Body.String(), `"reason":"not authorized to`, path)
		}
		_, err := w.srv.Db.GetUserByID(w.target.ID)
		require.NoError(t, err, "not deleted")
	})
	t.Run("residents are still theirs", func(t *testing.T) {
		requirePassed(t, w.send(t, manager, http.MethodPatch, user(w.resident), map[string]any{"name_first": "Changed", "doc_id": "R9"}))
		requirePassed(t, w.send(t, manager, http.MethodPost, user(w.resident)+"/student-password", nil))
	})
	t.Run("so is their own name", func(t *testing.T) {
		requirePassed(t, w.send(t, manager, http.MethodPatch, user(manager), map[string]any{"name_first": "Changed"}))
	})
}

// Adding an admin needs an A location, Add on the Admins screen and at least
// one group, and an admin can only give groups whose grants they hold
// themselves. The new admin can use what their groups allow straight away.
func TestCreateAdmin(t *testing.T) {
	w := seedAdminsWorld(t)
	officeViewer := createTestUser(t, w.srv, "officeviewer", models.FacilityAdmin, w.office)
	createGroupWith(t, w.srv, w.root, "Office Viewers", map[permissions.Screen]permissions.Grant{permissions.SecurityUsers: {}}, officeViewer)
	n := 0
	newAdmin := func(facility uint, groups ...uint) map[string]any {
		n++
		return map[string]any{"user": map[string]any{
			"username": "newadmin" + strconv.Itoa(n), "name_first": "New", "name_last": "Admin",
			"role": models.FacilityAdmin, "facility_id": facility,
		}, "group_ids": groups}
	}
	created := func(t *testing.T, rec *httptest.ResponseRecorder) *models.User {
		t.Helper()
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var body struct {
			Data struct {
				User models.User `json:"user"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		stored, err := w.srv.Db.GetUserByID(body.Data.User.ID)
		require.NoError(t, err)
		return stored
	}
	memberOf := func(t *testing.T, u *models.User) []uint {
		t.Helper()
		groups, err := w.srv.Db.UserPermissionGroups(u.ID)
		require.NoError(t, err)
		var ids []uint
		for _, g := range groups {
			if g.Member {
				ids = append(ids, g.ID)
			}
		}
		return ids
	}
	notCreated := func(t *testing.T) {
		t.Helper()
		_, err := w.srv.Db.GetUserByUsername("newadmin" + strconv.Itoa(n))
		require.Error(t, err, "not created")
	}

	t.Run("an institution's admin can't add admins, even with Add", func(t *testing.T) {
		requireRefused(t, w.send(t, w.northEditor, http.MethodPost, "/api/users", newAdmin(w.north, w.viewersGroup)), "")
		notCreated(t)
	})
	t.Run("View can't add", func(t *testing.T) {
		requireRefused(t, w.send(t, officeViewer, http.MethodPost, "/api/users", newAdmin(w.north, w.viewersGroup)), permissions.Add)
	})
	t.Run("a group is required", func(t *testing.T) {
		rec := w.send(t, w.editor, http.MethodPost, "/api/users", newAdmin(w.north))
		require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	})
	t.Run("an unknown group is refused", func(t *testing.T) {
		rec := w.send(t, w.editor, http.MethodPost, "/api/users", newAdmin(w.north, 99999))
		require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
		notCreated(t)
	})
	t.Run("a group with more access is refused", func(t *testing.T) {
		requireRefused(t, w.send(t, w.editor, http.MethodPost, "/api/users", newAdmin(w.north, w.coordsGroup)), "")
	})
	t.Run("an A location's admin chooses the location, A included", func(t *testing.T) {
		u := created(t, w.send(t, w.editor, http.MethodPost, "/api/users", newAdmin(w.office, w.editorsGroup)))
		assert.Equal(t, w.office, u.FacilityID)
		u = created(t, w.send(t, w.editor, http.MethodPost, "/api/users", newAdmin(w.office, w.viewersGroup)))
		assert.Equal(t, models.FacilityAdmin, u.Role)
		assert.Equal(t, []uint{w.viewersGroup}, memberOf(t, u))
		requirePassed(t, w.send(t, u, http.MethodGet, "/api/users?role=facility_admin", nil))
		u = created(t, w.send(t, w.editor, http.MethodPost, "/api/users", newAdmin(w.south, w.viewersGroup)))
		assert.Equal(t, w.south, u.FacilityID)
	})
	t.Run("a location that doesn't exist is refused", func(t *testing.T) {
		rec := w.send(t, w.editor, http.MethodPost, "/api/users", newAdmin(99999, w.viewersGroup))
		require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
		notCreated(t)
	})
	t.Run("no one adds a department admin", func(t *testing.T) {
		body := newAdmin(w.north, w.viewersGroup)
		body["user"].(map[string]any)["role"] = models.DepartmentAdmin
		requireRefused(t, w.send(t, w.editor, http.MethodPost, "/api/users", body), "")
	})
}

// Adding an admin saves them and their groups together: if the groups can't
// be saved, the admin isn't either, so adding them again works.
func TestCreateUserInGroupsSavesBothOrNeither(t *testing.T) {
	srv := newTestingServer()
	north := createTestFacility(t, srv, "North")
	root := createTestUser(t, srv, "groupmaker", models.SystemAdmin, north)
	group := createGroupWith(t, srv, root, "Admin Viewers", map[permissions.Screen]permissions.Grant{permissions.SecurityUsers: {}})
	newAdmin := func() *models.User {
		return &models.User{Username: "newadmin", NameFirst: "New", NameLast: "Admin", Role: models.FacilityAdmin, FacilityID: north}
	}

	err := srv.Db.CreateUserInGroups(newAdmin(), root.ID, []uint{group, 99999})
	require.Error(t, err)
	_, err = srv.Db.GetUserByUsername("newadmin")
	require.Error(t, err, "not created")

	admin := newAdmin()
	require.NoError(t, srv.Db.CreateUserInGroups(admin, root.ID, []uint{group}))
	groups, err := srv.Db.UserPermissionGroups(admin.ID)
	require.NoError(t, err)
	for _, g := range groups {
		assert.Equal(t, g.ID == group, g.Member, g.Name)
	}
}

// Only an admin who sees every facility moves another admin. No one moves
// themselves, residents move only by transfer, and a location that doesn't
// exist is refused.
func TestAdminLocationOnEdit(t *testing.T) {
	w := seedAdminsWorld(t)
	tests := []struct {
		name     string
		by       *models.User
		target   *models.User
		facility uint
		code     int
		want     uint
	}{
		{"an institution's admin can't move an admin", w.northEditor, w.target, w.south, http.StatusForbidden, w.north},
		{"an A location's admin moves an admin", w.editor, w.target, w.south, http.StatusOK, w.south},
		{"an A location's admin moves an admin to an A location", w.editor, w.target2, w.office, http.StatusOK, w.office},
		{"an A location's admin can't move themselves", w.editor, w.editor, w.north, http.StatusForbidden, w.office},
		{"an admin saves their own location unchanged", w.editor, w.editor, w.office, http.StatusOK, w.office},
		{"a system admin can't move themselves", w.root, w.root, w.south, http.StatusForbidden, w.north},
		{"a resident moves only by transfer", w.root, w.resident, w.south, http.StatusOK, w.north},
		{"a location that doesn't exist is refused", w.editor, w.target, 99999, http.StatusBadRequest, w.south},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			path := "/api/users/" + strconv.Itoa(int(tt.target.ID))
			body := map[string]any{"name_first": "Moved", "facility_id": tt.facility}
			if tt.target.Role == models.Student {
				body["doc_id"] = "R1"
			}
			rec := w.send(t, tt.by, http.MethodPatch, path, body)
			require.Equal(t, tt.code, rec.Code, rec.Body.String())
			stored, err := w.srv.Db.GetUserByID(tt.target.ID)
			require.NoError(t, err)
			assert.Equal(t, tt.want, stored.FacilityID)
		})
	}
}

// An admin's groups are changed on the Admins screen with Edit. No one
// changes their own, and an admin can only give or take away groups whose
// grants they hold themselves.
func TestSetAdminGroups(t *testing.T) {
	w := seedAdminsWorld(t)
	groups := func(u *models.User) string { return "/api/users/" + strconv.Itoa(int(u.ID)) + "/permission-groups" }
	set := func(ids ...uint) map[string]any { return map[string]any{"group_ids": ids} }
	tests := []struct {
		name   string
		by     *models.User
		target *models.User
		body   any
		want   int
	}{
		{"View can't", w.viewer, w.target, set(w.viewersGroup), http.StatusForbidden},
		{"an institution's admin can't, even with Edit", w.northEditor, w.target, set(w.viewersGroup, w.editorsGroup), http.StatusForbidden},
		{"Edit gives a group it holds", w.editor, w.target, set(w.viewersGroup, w.editorsGroup), http.StatusOK},
		{"Edit can't give a group with more", w.editor, w.target, set(w.viewersGroup, w.coordsGroup), http.StatusForbidden},
		{"no one changes their own", w.editor, w.editor, set(w.editorsGroup, w.viewersGroup), http.StatusForbidden},
		{"residents aren't in groups", w.editor, w.resident, set(w.viewersGroup), http.StatusBadRequest},
		{"an unknown group is refused", w.editor, w.target2, set(99999), http.StatusBadRequest},
		{"an admin keeps at least one group", w.editor, w.target2, set(), http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := w.send(t, tt.by, http.MethodPut, groups(tt.target), tt.body)
			require.Equal(t, tt.want, rec.Code, rec.Body.String())
		})
	}
}

// The Admins screen shows which groups the caller can give, so it can lock
// the rest instead of failing on Save.
func TestAdminsScreenShowsWhatCallerCanChange(t *testing.T) {
	w := seedAdminsWorld(t)
	decode := func(t *testing.T, rec *httptest.ResponseRecorder, into any) {
		t.Helper()
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), into))
	}
	type group struct {
		ID      uint `json:"id"`
		CanGive bool `json:"can_give"`
	}
	givable := func(t *testing.T, by *models.User, path string) map[uint]bool {
		t.Helper()
		var body struct {
			Data []group `json:"data"`
		}
		decode(t, w.send(t, by, http.MethodGet, path, nil), &body)
		got := map[uint]bool{}
		for _, g := range body.Data {
			got[g.ID] = g.CanGive
		}
		return got
	}
	ours := func(got map[uint]bool) map[uint]bool {
		return map[uint]bool{w.viewersGroup: got[w.viewersGroup], w.editorsGroup: got[w.editorsGroup], w.coordsGroup: got[w.coordsGroup]}
	}
	targetGroups := "/api/users/" + strconv.Itoa(int(w.target.ID)) + "/permission-groups"

	for _, path := range []string{"/api/permission-groups", targetGroups} {
		t.Run("groups an admin can give from "+path, func(t *testing.T) {
			assert.Equal(t, map[uint]bool{w.viewersGroup: true, w.editorsGroup: true, w.coordsGroup: false}, ours(givable(t, w.editor, path)))
		})
		t.Run("a system admin can give every group from "+path, func(t *testing.T) {
			assert.Equal(t, map[uint]bool{w.viewersGroup: true, w.editorsGroup: true, w.coordsGroup: true}, ours(givable(t, w.root, path)))
		})
	}

	t.Run("each admin's groups", func(t *testing.T) {
		otherGroup := createGroupWith(t, w.srv, w.root, "Zone Readers", map[permissions.Screen]permissions.Grant{permissions.SecurityUsers: {}}, w.target)
		var body struct {
			Data []struct {
				ID     uint               `json:"id"`
				Groups []models.GroupName `json:"groups"`
			} `json:"data"`
		}
		decode(t, w.send(t, w.root, http.MethodGet, "/api/users?per_page=100&role=facility_admin", nil), &body)
		got := map[uint][]models.GroupName{}
		for _, u := range body.Data {
			got[u.ID] = u.Groups
		}
		assert.Equal(t, []models.GroupName{{ID: w.viewersGroup, Name: "Admin Viewers"}, {ID: otherGroup, Name: "Zone Readers"}}, got[w.target.ID], "in name order")
		assert.Equal(t, []models.GroupName{{ID: w.coordsGroup, Name: "Coordinators"}}, got[w.boss.ID])
		assert.Equal(t, []models.GroupName{}, got[w.none.ID], "no groups is an empty list")
	})

	resettable := func(t *testing.T, by *models.User) map[uint]bool {
		t.Helper()
		var body struct {
			Data []struct {
				ID       uint `json:"id"`
				CanReset bool `json:"can_reset"`
			} `json:"data"`
		}
		decode(t, w.send(t, by, http.MethodGet, "/api/users?per_page=100&role=facility_admin", nil), &body)
		got := map[uint]bool{}
		for _, u := range body.Data {
			got[u.ID] = u.CanReset
		}
		return map[uint]bool{w.target.ID: got[w.target.ID], w.boss.ID: got[w.boss.ID], w.none.ID: got[w.none.ID]}
	}
	t.Run("whose password an admin can reset", func(t *testing.T) {
		assert.Equal(t, map[uint]bool{w.target.ID: true, w.boss.ID: false, w.none.ID: true}, resettable(t, w.editor))
	})
	t.Run("a system admin can reset every admin's password", func(t *testing.T) {
		assert.Equal(t, map[uint]bool{w.target.ID: true, w.boss.ID: true, w.none.ID: true}, resettable(t, w.root))
	})
}

// A new database starts with SuperAdmin at Central Office, an A location.
// SuperAdmin's first login, the database's first password set, takes Central
// Office's timezone from their browser; later ones, a password change that
// isn't a first login, a change that fails, and everyone else's leave every
// location alone.
func TestFirstLoginSetsCentralOfficeTimezone(t *testing.T) {
	srv := newTestingServer()
	fakeKratos(t, srv, http.StatusCreated)
	srv.register(srv.registerAuthRoutes)
	root, err := srv.Db.GetUserByID(1)
	require.NoError(t, err)
	require.NoError(t, srv.Db.Model(root).Update("kratos_id", "kratos-1").Error)
	office, err := srv.Db.GetFacilityByID(int(root.FacilityID))
	require.NoError(t, err)
	require.Equal(t, "Central Office", office.Name)
	require.Equal(t, models.AdminLocation, office.LocationType)
	north := createTestFacility(t, srv, "North")
	northAdmin := createTestUser(t, srv, "northadmin", models.FacilityAdmin, north)
	require.NoError(t, srv.Db.Model(northAdmin).Update("kratos_id", "kratos-2").Error)
	northSysAdmin := createTestUser(t, srv, "northsysadmin", models.SystemAdmin, north)
	require.NoError(t, srv.Db.Model(northSysAdmin).Update("kratos_id", "kratos-3").Error)

	changePassword := func(t *testing.T, user *models.User, timezone string, firstLogin bool) *httptest.ResponseRecorder {
		t.Helper()
		body := fmt.Sprintf(`{"password":"ChangeMe1","confirm":"ChangeMe1","timezone":%q}`, timezone)
		claims := Claims{UserID: user.ID, Role: user.Role, FacilityID: user.FacilityID, PasswordReset: firstLogin}
		rec := httptest.NewRecorder()
		srv.Mux.ServeHTTP(rec, featureControlRequest(t, http.MethodPost, "/api/reset-password", body, claims))
		return rec
	}
	setPassword := func(t *testing.T, user *models.User, timezone string) *httptest.ResponseRecorder {
		t.Helper()
		return changePassword(t, user, timezone, true)
	}
	timezone := func(t *testing.T, id uint) string {
		t.Helper()
		f, err := srv.Db.GetFacilityByID(int(id))
		require.NoError(t, err)
		return f.Timezone
	}

	t.Run("an unknown timezone is refused", func(t *testing.T) {
		rec := setPassword(t, root, "Mars/Olympus")
		require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
		require.Equal(t, "America/Chicago", timezone(t, office.ID))
	})
	t.Run("a password change that isn't a first login leaves it alone", func(t *testing.T) {
		rec := changePassword(t, root, "America/New_York", false)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, "America/Chicago", timezone(t, office.ID))
		// So the first login below is still the database's first password set.
		require.NoError(t, srv.Db.Where("action = ?", models.SetPassword).Delete(&models.UserAccountHistory{}).Error)
	})
	t.Run("a first login whose password change fails leaves it alone", func(t *testing.T) {
		failing := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer failing.Close()
		working := srv.OryClient
		cfg := ory.NewConfiguration()
		cfg.Servers = ory.ServerConfigurations{{URL: failing.URL}}
		srv.OryClient = ory.NewAPIClient(cfg)
		defer func() { srv.OryClient = working }()
		rec := setPassword(t, root, "America/Anchorage")
		require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
		require.Equal(t, "America/Chicago", timezone(t, office.ID))
	})
	t.Run("SuperAdmin's first password sets Central Office's timezone", func(t *testing.T) {
		rec := setPassword(t, root, "America/Anchorage")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, "America/Anchorage", timezone(t, office.ID))
	})
	t.Run("a later password leaves it alone", func(t *testing.T) {
		rec := setPassword(t, root, "America/New_York")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, "America/Anchorage", timezone(t, office.ID))
	})
	t.Run("an admin's password leaves their location alone", func(t *testing.T) {
		rec := setPassword(t, northAdmin, "America/New_York")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, "America/Chicago", timezone(t, north))
	})
	t.Run("a new system admin's first password leaves their location alone", func(t *testing.T) {
		rec := setPassword(t, northSysAdmin, "America/New_York")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, "America/Chicago", timezone(t, north))
	})
}
