package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/UnlockedLabs/unlocked-contracts/identity"
	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// permissionWorld is a facility with one user of each role.
type permissionWorld struct {
	srv                                     *Server
	sysAdmin, deptAdmin, facAdmin, resident *models.User
}

func seedPermissionWorld(t *testing.T) permissionWorld {
	t.Helper()
	srv := newTestingServer()
	srv.register(srv.registerPermissionRoutes)
	facility := createTestFacility(t, srv, "Permissions North")
	return permissionWorld{
		srv:       srv,
		sysAdmin:  createTestUser(t, srv, "permsys", models.SystemAdmin, facility),
		deptAdmin: createTestUser(t, srv, "permdept", models.DepartmentAdmin, facility),
		facAdmin:  createTestUser(t, srv, "permfac", models.FacilityAdmin, facility),
		resident:  createTestUser(t, srv, "permres", models.Student, facility),
	}
}

// call sends a request as user, with a JSON body when body isn't nil and a
// CSRF token, and returns the response.
func (w permissionWorld) call(t *testing.T, user *models.User, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		b, err := json.Marshal(body)
		require.NoError(t, err)
		reader = bytes.NewReader(b)
	} else {
		reader = bytes.NewReader(nil)
	}
	r := httptest.NewRequest(method, path, reader)
	claims, err := json.Marshal(Claims{UserID: user.ID, Username: user.Username, Role: user.Role, FacilityID: user.FacilityID})
	require.NoError(t, err)
	r.Header.Set("X-Test-Claims", string(claims))
	r.Header.Set("X-CSRF-Token", "token")
	r.AddCookie(&http.Cookie{Name: "csrf_token", Value: "token"})
	rec := httptest.NewRecorder()
	w.srv.Mux.ServeHTTP(rec, r)
	return rec
}

// createGroup adds a group as the system admin and returns its id.
func (w permissionWorld) createGroup(t *testing.T, name string) uint {
	t.Helper()
	rec := w.call(t, w.sysAdmin, http.MethodPost, "/api/permission-groups", permissionGroupRequest{Name: name})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var resp models.Resource[models.PermissionGroup]
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
	return resp.Data.ID
}

func (w permissionWorld) changeLog(t *testing.T) []models.PermissionChangeLog {
	t.Helper()
	var entries []models.PermissionChangeLog
	require.NoError(t, w.srv.Db.Order("id").Find(&entries).Error)
	return entries
}

// Each route needs its security screen's permission, so an admin in no group
// is refused with a 403 naming it, and residents get no further than the
// admin check.
func TestPermissionRoutesNeedTheirScreen(t *testing.T) {
	w := seedPermissionWorld(t)
	group := w.createGroup(t, "Coordinators")
	routes := []struct{ method, path string }{
		{http.MethodGet, "/api/permission-screens"},
		{http.MethodGet, "/api/permission-screens/available"},
		{http.MethodPost, "/api/permission-screens"},
		{http.MethodPatch, "/api/permission-screens/programs"},
		{http.MethodGet, "/api/permission-groups"},
		{http.MethodPost, "/api/permission-groups"},
		{http.MethodGet, fmt.Sprintf("/api/permission-groups/%d", group)},
		{http.MethodPatch, fmt.Sprintf("/api/permission-groups/%d", group)},
		{http.MethodDelete, fmt.Sprintf("/api/permission-groups/%d", group)},
		{http.MethodGet, fmt.Sprintf("/api/permission-groups/%d/screens", group)},
		{http.MethodPost, fmt.Sprintf("/api/permission-groups/%d/screens", group)},
		{http.MethodPatch, fmt.Sprintf("/api/permission-groups/%d/screens", group)},
		{http.MethodDelete, fmt.Sprintf("/api/permission-groups/%d/screens/programs", group)},
		{http.MethodGet, fmt.Sprintf("/api/users/%d/permission-groups", w.facAdmin.ID)},
		{http.MethodPut, fmt.Sprintf("/api/users/%d/permission-groups", w.facAdmin.ID)},
	}
	for _, rt := range routes {
		for _, user := range []*models.User{w.deptAdmin, w.facAdmin, w.resident} {
			t.Run(fmt.Sprintf("%s %s as %s", rt.method, rt.path, user.Role), func(t *testing.T) {
				rec := httptest.NewRecorder()
				w.srv.Mux.ServeHTTP(rec, featureControlRequest(t, rt.method, rt.path, "{}", enforcedClaims(t, w.srv, user)))
				want := http.StatusForbidden
				if user == w.resident {
					want = http.StatusUnauthorized
				}
				assert.Equal(t, want, rec.Code, rec.Body.String())
			})
		}
	}
	assert.Len(t, w.changeLog(t), 1, "only the system admin's create is logged")
}

// The group list, a group's screen grid and its delete rule, step by step as
// an admin would use them.
func TestPermissionGroupLifecycle(t *testing.T) {
	w := seedPermissionWorld(t)
	coordinators := w.createGroup(t, "Coordinators")
	w.createGroup(t, "Auditors")
	group := fmt.Sprintf("/api/permission-groups/%d", coordinators)
	screens := group + "/screens"

	steps := []struct {
		name       string
		method     string
		path       string
		body       any
		wantStatus int
	}{
		{"a name in another case is taken", http.MethodPost, "/api/permission-groups", permissionGroupRequest{Name: " coordinators "}, http.StatusConflict},
		{"a blank name is refused", http.MethodPost, "/api/permission-groups", permissionGroupRequest{Name: "  "}, http.StatusBadRequest},
		{"a name over 255 characters is refused", http.MethodPost, "/api/permission-groups", permissionGroupRequest{Name: strings.Repeat("a", 256)}, http.StatusBadRequest},
		{"renaming onto another group's name is refused", http.MethodPatch, group, permissionGroupRequest{Name: "AUDITORS"}, http.StatusConflict},
		{"renaming keeps the group's own name free", http.MethodPatch, group, permissionGroupRequest{Name: "coordinators", Description: new(string)}, http.StatusOK},
		{"saving a group as it is changes nothing", http.MethodPatch, group, permissionGroupRequest{Name: "coordinators"}, http.StatusOK},
		{"a screen is added", http.MethodPost, screens, groupScreenRequest{ScreenName: permissions.Programs, CanAdd: true}, http.StatusCreated},
		{"the same screen can't be added twice", http.MethodPost, screens, groupScreenRequest{ScreenName: permissions.Programs}, http.StatusConflict},
		{"an unknown screen can't be added", http.MethodPost, screens, groupScreenRequest{ScreenName: "nope"}, http.StatusBadRequest},
		{"a second screen is added", http.MethodPost, screens, groupScreenRequest{ScreenName: permissions.Reports}, http.StatusCreated},
		{"the grid saves its flags at once", http.MethodPatch, screens, []groupScreenRequest{{ScreenName: permissions.Programs, CanEdit: true}, {ScreenName: permissions.Reports}}, http.StatusOK},
		{"the grid can't set a screen the group lacks", http.MethodPatch, screens, []groupScreenRequest{{ScreenName: permissions.Classes, CanAdd: true}}, http.StatusBadRequest},
		{"the grid can't list a screen twice", http.MethodPatch, screens, []groupScreenRequest{{ScreenName: permissions.Programs}, {ScreenName: permissions.Programs}}, http.StatusBadRequest},
		{"a group with screens can't be deleted", http.MethodDelete, group, nil, http.StatusConflict},
		{"a screen is removed", http.MethodDelete, screens + "/programs", nil, http.StatusOK},
		{"a screen the group lacks can't be removed", http.MethodDelete, screens + "/programs", nil, http.StatusBadRequest},
		{"the last screen is removed", http.MethodDelete, screens + "/program_reports", nil, http.StatusOK},
		{"an empty group is deleted", http.MethodDelete, group, nil, http.StatusOK},
		{"a deleted group is gone", http.MethodGet, group, nil, http.StatusBadRequest},
		{"a missing group's screens can't be changed", http.MethodPost, screens, groupScreenRequest{ScreenName: permissions.Programs}, http.StatusBadRequest},
		{"a group id must be a number", http.MethodGet, "/api/permission-groups/abc", nil, http.StatusBadRequest},
	}
	for _, step := range steps {
		rec := w.call(t, w.sysAdmin, step.method, step.path, step.body)
		require.Equal(t, step.wantStatus, rec.Code, "%s: %s", step.name, rec.Body.String())
	}

	var actions []string
	for _, e := range w.changeLog(t) {
		if e.GroupID != nil && *e.GroupID == coordinators {
			assert.Equal(t, w.sysAdmin.ID, *e.AdminID)
			actions = append(actions, string(e.Action))
		}
	}
	assert.Equal(t, []string{
		"group_created", "group_updated", // saving it unchanged isn't logged
		"group_screen_added", "group_screen_added",
		"group_screen_updated", // only programs changed; reports was already view only
		"group_screen_removed", "group_screen_removed",
		"group_deleted",
	}, actions)
}

// The grid shows each screen's flags as saved, and the list shows counts.
func TestGroupScreensAndList(t *testing.T) {
	w := seedPermissionWorld(t)
	id := w.createGroup(t, "Coordinators")
	w.createGroup(t, "Auditors")
	screens := fmt.Sprintf("/api/permission-groups/%d/screens", id)
	for _, req := range []groupScreenRequest{
		{ScreenName: permissions.Programs, CanAdd: true, CanDelete: true},
		{ScreenName: permissions.Attendance, CanEdit: true},
	} {
		require.Equal(t, http.StatusCreated, w.call(t, w.sysAdmin, http.MethodPost, screens, req).Code)
	}
	put := w.call(t, w.sysAdmin, http.MethodPut, fmt.Sprintf("/api/users/%d/permission-groups", w.facAdmin.ID), userPermissionGroupsRequest{GroupIDs: []uint{id}})
	require.Equal(t, http.StatusOK, put.Code, put.Body.String())

	rec := w.call(t, w.sysAdmin, http.MethodGet, screens, nil)
	require.Equal(t, http.StatusOK, rec.Code)
	var rows models.Resource[[]models.GroupScreenRow]
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &rows))
	assert.Equal(t, []models.GroupScreenRow{
		{ScreenName: permissions.Attendance, Title: string(permissions.Attendance), CanEdit: true},
		{ScreenName: permissions.Programs, Title: string(permissions.Programs), CanAdd: true, CanDelete: true},
	}, rows.Data)

	tests := []struct {
		search string
		want   []string
	}{
		{"", []string{"Auditors", "Coordinators"}},
		{"COORD", []string{"Coordinators"}},
		{"nobody", []string{}},
	}
	for _, tt := range tests {
		t.Run("search "+tt.search, func(t *testing.T) {
			rec := w.call(t, w.sysAdmin, http.MethodGet, "/api/permission-groups?search="+tt.search, nil)
			require.Equal(t, http.StatusOK, rec.Code)
			var list models.Resource[[]models.PermissionGroupSummary]
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &list))
			names := []string{}
			for _, g := range list.Data {
				names = append(names, g.Name)
				if g.ID == id {
					assert.Equal(t, 2, g.ScreenCount)
					assert.Equal(t, 1, g.MemberCount)
				}
			}
			assert.Equal(t, tt.want, names)
		})
	}
}

// The user page's group checkboxes: only facility and department admins can
// be members, no one changes their own groups, and saving changes only what
// differs.
func TestSetUserPermissionGroups(t *testing.T) {
	w := seedPermissionWorld(t)
	coordinators := w.createGroup(t, "Coordinators")
	auditors := w.createGroup(t, "Auditors")
	path := func(u *models.User) string { return fmt.Sprintf("/api/users/%d/permission-groups", u.ID) }

	tests := []struct {
		name       string
		user       *models.User
		groups     []uint
		wantStatus int
	}{
		{"no one changes their own groups", w.sysAdmin, []uint{coordinators}, http.StatusForbidden},
		{"a resident can't be in a group", w.resident, []uint{coordinators}, http.StatusBadRequest},
		{"an unknown group is refused", w.facAdmin, []uint{coordinators, 9999}, http.StatusBadRequest},
		{"a facility admin joins two groups", w.facAdmin, []uint{auditors, coordinators, auditors}, http.StatusOK},
		{"saving the same groups changes nothing", w.facAdmin, []uint{coordinators, auditors}, http.StatusOK},
		{"unticking a group leaves it", w.facAdmin, []uint{auditors}, http.StatusOK},
		{"a department admin joins a group", w.deptAdmin, []uint{coordinators}, http.StatusOK},
	}
	for _, tt := range tests {
		rec := w.call(t, w.sysAdmin, http.MethodPut, path(tt.user), userPermissionGroupsRequest{GroupIDs: tt.groups})
		require.Equal(t, tt.wantStatus, rec.Code, "%s: %s", tt.name, rec.Body.String())
	}

	rec := w.call(t, w.sysAdmin, http.MethodGet, path(w.facAdmin), nil)
	require.Equal(t, http.StatusOK, rec.Code)
	var resp models.Resource[[]models.UserPermissionGroup]
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
	member := map[string]bool{}
	for _, g := range resp.Data {
		member[g.Name] = g.Member
	}
	assert.Equal(t, map[string]bool{"Auditors": true, "Coordinators": false}, member)

	var changes []string
	for _, e := range w.changeLog(t) {
		if e.UserID != nil && *e.UserID == w.facAdmin.ID {
			changes = append(changes, fmt.Sprintf("%s %d", e.Action, *e.GroupID))
		}
	}
	assert.Equal(t, []string{
		fmt.Sprintf("group_user_added %d", coordinators),
		fmt.Sprintf("group_user_added %d", auditors),
		fmt.Sprintf("group_user_removed %d", coordinators),
	}, changes)

	// Like every route for one user, a missing user is out of reach.
	missing := w.call(t, w.sysAdmin, http.MethodGet, "/api/users/9999/permission-groups", nil)
	assert.Equal(t, http.StatusUnauthorized, missing.Code)
}

// A screen's changes are saved and logged, saving it unchanged isn't logged,
// and an unknown screen or a blank title is refused. A save without the
// switch leaves it as it is, so editing the name can't undo another admin
// switching it.
func TestUpdatePermissionScreen(t *testing.T) {
	w := seedPermissionWorld(t)
	tests := []struct {
		name       string
		screen     string
		body       map[string]any
		wantStatus int
	}{
		{"switched on", "programs", map[string]any{"title": "Programs", "enforced": true}, http.StatusOK},
		{"saving it as it is changes nothing", "programs", map[string]any{"title": "Programs", "enforced": true}, http.StatusOK},
		{"a description is added without the switch", "programs", map[string]any{"title": "Programs", "description": "Program list"}, http.StatusOK},
		{"saving its description as it is changes nothing", "programs", map[string]any{"title": "Programs", "description": "Program list"}, http.StatusOK},
		{"a blank title is refused", "programs", map[string]any{"title": " "}, http.StatusBadRequest},
		{"an unknown screen is refused", "nope", map[string]any{"title": "Nope"}, http.StatusBadRequest},
	}
	for _, tt := range tests {
		rec := w.call(t, w.sysAdmin, http.MethodPatch, "/api/permission-screens/"+tt.screen, tt.body)
		require.Equal(t, tt.wantStatus, rec.Code, "%s: %s", tt.name, rec.Body.String())
	}
	enforced, err := w.srv.Db.EnforcedScreens()
	require.NoError(t, err)
	assert.Equal(t, []permissions.Screen{permissions.Programs}, enforced)

	log := w.changeLog(t)
	require.Len(t, log, 2)
	assert.Equal(t, models.ScreenUpdated, log[0].Action)
	assert.JSONEq(t, `{"title":"programs","description":null,"enforced":false}`, *log[0].OldValue)
	assert.JSONEq(t, `{"title":"Programs","description":null,"enforced":true}`, *log[0].NewValue)
	assert.JSONEq(t, `{"title":"Programs","description":"Program list","enforced":true}`, *log[1].NewValue)
}

// Only a screen the code knows and that isn't there yet can be added, so
// none can be made up. It starts switched off and in no group, whatever is
// sent.
func TestAddPermissionScreen(t *testing.T) {
	w := seedPermissionWorld(t)
	available := func() []permissions.Screen {
		rec := w.call(t, w.sysAdmin, http.MethodGet, "/api/permission-screens/available", nil)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var resp models.Resource[[]permissions.Screen]
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
		require.NotNil(t, resp.Data)
		return resp.Data
	}
	require.Empty(t, available())
	require.NoError(t, w.srv.Db.Delete(&models.PermissionScreen{}, "name IN ?", []permissions.Screen{permissions.Attendance, permissions.Reports}).Error)
	require.Equal(t, []permissions.Screen{permissions.Attendance, permissions.Reports}, available())

	steps := []struct {
		name       string
		body       map[string]any
		wantStatus int
	}{
		{"a made-up screen", map[string]any{"name": "payroll", "title": "Payroll"}, http.StatusBadRequest},
		{"no screen", map[string]any{"title": "Reports"}, http.StatusBadRequest},
		{"a blank title", map[string]any{"name": permissions.Reports, "title": " "}, http.StatusBadRequest},
		{"a screen the code knows", map[string]any{"name": permissions.Reports, "title": " Reports ", "description": " Program reports ", "enforced": true}, http.StatusCreated},
		{"the same screen again", map[string]any{"name": permissions.Reports, "title": "Other"}, http.StatusConflict},
	}
	for _, step := range steps {
		rec := w.call(t, w.sysAdmin, http.MethodPost, "/api/permission-screens", step.body)
		require.Equal(t, step.wantStatus, rec.Code, "%s: %s", step.name, rec.Body.String())
	}
	assert.Equal(t, []permissions.Screen{permissions.Attendance}, available())

	var got models.PermissionScreen
	require.NoError(t, w.srv.Db.First(&got, "name = ?", permissions.Reports).Error)
	assert.Equal(t, "Reports", got.Title)
	assert.Equal(t, "Program reports", *got.Description)
	assert.False(t, got.Enforced)
	var inGroups int64
	require.NoError(t, w.srv.Db.Model(&models.PermissionGroupScreen{}).Where("screen_name = ?", permissions.Reports).Count(&inGroups).Error)
	assert.Zero(t, inGroups)

	log := w.changeLog(t)
	require.Len(t, log, 1)
	assert.Equal(t, models.ScreenCreated, log[0].Action)
	assert.Equal(t, w.sysAdmin.ID, *log[0].AdminID)
	assert.Equal(t, permissions.Reports, *log[0].ScreenName)
	assert.Nil(t, log[0].OldValue)
	assert.JSONEq(t, `{"title":"Reports","description":"Program reports","enforced":false}`, *log[0].NewValue)
}

// The claims core builds, and hands Programs through /internal/v1/claims,
// carry what the user's groups add up to and which screens are switched on.
// Permissions don't govern system admins or residents, so theirs are empty.
func TestClaimsCarryPermissions(t *testing.T) {
	w := seedPermissionWorld(t)
	w.srv.registerInternalRoutes()
	adders, editors := w.createGroup(t, "Adders"), w.createGroup(t, "Editors")
	for _, s := range []struct {
		group uint
		req   groupScreenRequest
	}{
		{adders, groupScreenRequest{ScreenName: permissions.Programs, CanAdd: true}},
		{editors, groupScreenRequest{ScreenName: permissions.Programs, CanEdit: true}},
		{editors, groupScreenRequest{ScreenName: permissions.Classes}},
	} {
		rec := w.call(t, w.sysAdmin, http.MethodPost, fmt.Sprintf("/api/permission-groups/%d/screens", s.group), s.req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	}
	for _, u := range []*models.User{w.facAdmin, w.deptAdmin} {
		rec := w.call(t, w.sysAdmin, http.MethodPut, fmt.Sprintf("/api/users/%d/permission-groups", u.ID), userPermissionGroupsRequest{GroupIDs: []uint{adders, editors}})
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	}
	require.NoError(t, w.srv.Db.Create(&models.PermissionGroupUser{GroupID: adders, UserID: w.sysAdmin.ID}).Error)
	require.NoError(t, w.srv.Db.Create(&models.PermissionGroupUser{GroupID: adders, UserID: w.resident.ID}).Error)
	rec := w.call(t, w.sysAdmin, http.MethodPatch, "/api/permission-screens/program_classes", map[string]any{"title": "Classes", "enforced": true})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	grouped := map[permissions.Screen]permissions.Grant{
		permissions.Programs: {Add: true, Edit: true},
		permissions.Classes:  {},
	}
	tests := []struct {
		user         *models.User
		wantGrants   map[permissions.Screen]permissions.Grant
		wantEnforced []permissions.Screen
	}{
		{w.facAdmin, grouped, []permissions.Screen{permissions.Classes}},
		{w.deptAdmin, grouped, []permissions.Screen{permissions.Classes}},
		{w.sysAdmin, map[permissions.Screen]permissions.Grant{}, []permissions.Screen{}},
		{w.resident, map[permissions.Screen]permissions.Grant{}, []permissions.Screen{}},
	}
	for _, tt := range tests {
		t.Run(string(tt.user.Role), func(t *testing.T) {
			kratosID := "kratos-" + tt.user.Username
			require.NoError(t, w.srv.Db.Model(tt.user).Update("kratos_id", kratosID).Error)
			rec := httptest.NewRecorder()
			w.srv.Mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/internal/v1/claims?kratos_id="+kratosID, nil))
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			var resp models.Resource[identity.Claims]
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
			assert.Equal(t, tt.wantGrants, resp.Data.Permissions)
			assert.Equal(t, tt.wantEnforced, resp.Data.EnforcedScreens)
		})
	}
}

func seedUserWorld(t *testing.T) permissionWorld {
	t.Helper()
	w := seedPermissionWorld(t)
	w.srv.register(w.srv.registerUserRoutes)
	return w
}

// No one can create a user with more access than their own, since a system
// admin isn't limited by permissions. Admins add residents, and those who see
// every facility add facility admins too.
func TestCreateUserRoles(t *testing.T) {
	w := seedUserWorld(t)
	staff := w.createGroup(t, "Staff")
	tests := []struct {
		creator *models.User
		allowed []models.UserRole
	}{
		{w.sysAdmin, []models.UserRole{models.Student, models.FacilityAdmin, models.DepartmentAdmin, models.SystemAdmin}},
		{w.deptAdmin, []models.UserRole{models.Student, models.FacilityAdmin}},
		{w.facAdmin, []models.UserRole{models.Student}},
	}
	n := 0
	for _, tt := range tests {
		for _, role := range []models.UserRole{models.Student, models.FacilityAdmin, models.DepartmentAdmin, models.SystemAdmin, "owner", ""} {
			t.Run(fmt.Sprintf("%s creates %q", tt.creator.Role, role), func(t *testing.T) {
				n++
				username := fmt.Sprintf("created%d", n)
				rec := w.call(t, tt.creator, http.MethodPost, "/api/users", map[string]any{"user": map[string]any{
					"username": username, "name_first": "New", "name_last": "User", "role": role,
					"facility_id": tt.creator.FacilityID, "doc_id": fmt.Sprintf("D%d", n),
				}, "group_ids": []uint{staff}})
				var count int64
				require.NoError(t, w.srv.Db.Model(&models.User{}).Where("username = ?", username).Count(&count).Error)
				if slices.Contains(tt.allowed, role) {
					require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
					require.EqualValues(t, 1, count)
					return
				}
				require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
				require.Zero(t, count)
			})
		}
	}
}

// Creating a user takes only the forms' fields, so it can't choose the
// record or login, or get around a facility admin's own facility.
func TestCreateUserIgnoresOtherFields(t *testing.T) {
	w := seedUserWorld(t)
	other := createTestFacility(t, w.srv, "Permissions South")
	rec := w.call(t, w.facAdmin, http.MethodPost, "/api/users", map[string]any{"user": map[string]any{
		"username": "newresident", "name_first": "New", "name_last": "Resident", "role": models.Student, "doc_id": "N1",
		"id": 987654, "kratos_id": "someone-elses-login", "deactivated_at": "2026-01-01T00:00:00Z",
		"facility_id": other, "facility": map[string]any{"id": other, "name": "Renamed", "timezone": "America/Chicago"},
	}})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var got models.User
	require.NoError(t, w.srv.Db.First(&got, "username = ?", "newresident").Error)
	assert.NotEqual(t, uint(987654), got.ID)
	assert.Nil(t, got.KratosID)
	assert.Nil(t, got.DeactivatedAt)
	assert.Equal(t, w.facAdmin.FacilityID, got.FacilityID)
}

// Updating a user never changes their role, login or record, or anyone
// else's, and only admins who can switch facility can change someone else's
// facility.
func TestUpdateUserKeepsAccess(t *testing.T) {
	tests := []struct {
		name       string
		users      func(permissionWorld) (by, target *models.User)
		wantsOther bool
	}{
		{"a facility admin, themself", func(w permissionWorld) (*models.User, *models.User) { return w.facAdmin, w.facAdmin }, false},
		{"a facility admin, a resident", func(w permissionWorld) (*models.User, *models.User) { return w.facAdmin, w.resident }, false},
		{"a department admin, themself", func(w permissionWorld) (*models.User, *models.User) { return w.deptAdmin, w.deptAdmin }, false},
		{"a system admin, a facility admin", func(w permissionWorld) (*models.User, *models.User) { return w.sysAdmin, w.facAdmin }, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := seedUserWorld(t)
			other := createTestFacility(t, w.srv, "Permissions South")
			victim := createTestUser(t, w.srv, "permvictim", models.SystemAdmin, other)
			by, target := tt.users(w)
			// No one moves themselves; TestAdminLocationOnEdit covers that.
			facility := other
			if by == target {
				facility = target.FacilityID
			}
			rec := w.call(t, by, http.MethodPatch, fmt.Sprintf("/api/users/%d", target.ID), map[string]any{
				"name_first": "Changed", "role": models.SystemAdmin, "id": victim.ID, "doc_id": "R1",
				"kratos_id": "someone-elses-login", "deactivated_at": "2026-01-01T00:00:00Z",
				"facility_id": facility,
			})
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var got, gotVictim models.User
			require.NoError(t, w.srv.Db.First(&got, target.ID).Error)
			assert.Equal(t, "Changed", got.NameFirst)
			assert.Equal(t, target.Role, got.Role)
			assert.Nil(t, got.KratosID)
			assert.Nil(t, got.DeactivatedAt)
			wantFacility := target.FacilityID
			if tt.wantsOther {
				wantFacility = other
			}
			assert.Equal(t, wantFacility, got.FacilityID)
			require.NoError(t, w.srv.Db.First(&gotVictim, victim.ID).Error)
			assert.Equal(t, "Test", gotVictim.NameFirst)
			assert.Nil(t, gotVictim.KratosID)
		})
	}
}

// Each of these alone would give an admin more access.
func TestUpdateUserCannotRaiseOwnAccess(t *testing.T) {
	for field, value := range map[string]any{
		"role":      models.SystemAdmin,
		"kratos_id": "someone-elses-login",
	} {
		t.Run(field, func(t *testing.T) {
			w := seedUserWorld(t)
			rec := w.call(t, w.facAdmin, http.MethodPatch, fmt.Sprintf("/api/users/%d", w.facAdmin.ID), map[string]any{field: value})
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			var got models.User
			require.NoError(t, w.srv.Db.First(&got, w.facAdmin.ID).Error)
			assert.Equal(t, models.FacilityAdmin, got.Role)
			assert.Nil(t, got.KratosID)
		})
	}
}

// Admins can't update a user with more access than their own. The route's
// check refuses it, with the 401 every refused route check returns.
func TestUpdateUserAboveRole(t *testing.T) {
	w := seedUserWorld(t)
	tests := []struct {
		by, target *models.User
	}{
		{w.facAdmin, w.deptAdmin},
		{w.facAdmin, w.sysAdmin},
		{w.deptAdmin, w.sysAdmin},
	}
	for _, tt := range tests {
		t.Run(fmt.Sprintf("%s updates %s", tt.by.Role, tt.target.Role), func(t *testing.T) {
			rec := w.call(t, tt.by, http.MethodPatch, fmt.Sprintf("/api/users/%d", tt.target.ID), map[string]any{"name_first": "Changed"})
			require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
			var got models.User
			require.NoError(t, w.srv.Db.First(&got, tt.target.ID).Error)
			assert.Equal(t, "Test", got.NameFirst)
		})
	}
}

// Admins with the other security screens manage groups and screens, but give
// a group only access they hold themselves, change only what they hold, and
// can't switch a screen's permissions on or off: switching one off opens it
// to every admin.
func TestSecurityScreensGiveOnlyHeldAccess(t *testing.T) {
	w := seedAdminsWorld(t)
	full := permissions.Grant{Add: true, Edit: true, Delete: true}
	keeper := createTestUser(t, w.srv, "groupkeeper", models.FacilityAdmin, w.office)
	createGroupWith(t, w.srv, w.root, "Group Keepers", map[permissions.Screen]permissions.Grant{
		permissions.SecurityGroups: full, permissions.SecurityGroupPermissions: full,
		permissions.SecurityScreens: full, permissions.Programs: {},
	}, keeper)
	gridKeeper := createTestUser(t, w.srv, "gridkeeper", models.FacilityAdmin, w.office)
	createGroupWith(t, w.srv, w.root, "Grid Keepers", map[permissions.Screen]permissions.Grant{
		permissions.SecurityGroupPermissions: {Add: true},
	}, gridKeeper)
	empty := createGroupWith(t, w.srv, w.root, "Empty", nil, w.target)
	screens := func(group uint) string { return fmt.Sprintf("/api/permission-groups/%d/screens", group) }
	row := func(screen permissions.Screen, g permissions.Grant) groupScreenRequest {
		return groupScreenRequest{ScreenName: screen, CanAdd: g.Add, CanEdit: g.Edit, CanDelete: g.Delete}
	}
	tests := []struct {
		name   string
		by     *models.User
		method string
		path   string
		body   any
		want   int
	}{
		{"Admins View lists groups", w.viewer, http.MethodGet, "/api/permission-groups", nil, http.StatusOK},
		{"Admins View can't add a group", w.viewer, http.MethodPost, "/api/permission-groups", permissionGroupRequest{Name: "Mine"}, http.StatusForbidden},
		{"User Groups Add adds a group", keeper, http.MethodPost, "/api/permission-groups", permissionGroupRequest{Name: "Theirs"}, http.StatusCreated},
		{"Group Permissions lists the screens to give", gridKeeper, http.MethodGet, "/api/permission-screens", nil, http.StatusOK},
		{"Admins View can't list the screens", w.viewer, http.MethodGet, "/api/permission-screens", nil, http.StatusForbidden},
		{"a held screen is given", keeper, http.MethodPost, screens(empty), row(permissions.Programs, permissions.Grant{}), http.StatusCreated},
		{"an unheld screen isn't", keeper, http.MethodPost, screens(empty), row(permissions.Classes, permissions.Grant{}), http.StatusForbidden},
		{"more than held isn't", keeper, http.MethodPatch, screens(empty), []groupScreenRequest{row(permissions.Programs, full)}, http.StatusForbidden},
		{"what another group has beyond the caller can't be changed", keeper, http.MethodPatch, screens(w.coordsGroup), []groupScreenRequest{row(permissions.Programs, permissions.Grant{})}, http.StatusForbidden},
		{"or taken away", keeper, http.MethodDelete, screens(w.coordsGroup) + "/programs", nil, http.StatusForbidden},
		{"a held screen is taken away", keeper, http.MethodDelete, screens(empty) + "/programs", nil, http.StatusOK},
		{"a screen's title is changed", keeper, http.MethodPatch, "/api/permission-screens/programs", map[string]any{"title": "Programs", "enforced": false}, http.StatusOK},
		{"its switch isn't", keeper, http.MethodPatch, "/api/permission-screens/programs", map[string]any{"title": "Programs", "enforced": true}, http.StatusForbidden},
		{"a system admin switches it", w.root, http.MethodPatch, "/api/permission-screens/programs", map[string]any{"title": "Programs", "enforced": true}, http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := w.send(t, tt.by, tt.method, tt.path, tt.body)
			require.Equal(t, tt.want, rec.Code, rec.Body.String())
		})
	}
}

// Facilities, Knowledge Center Insights and Platform Insights are each a
// screen: their routes name it, and the permission middleware refuses an admin
// without the grant.
func TestPageRoutesNameTheirScreen(t *testing.T) {
	srv := newTestingServer()
	routes := map[string]*routePermission{}
	for _, register := range []func() []routeDef{srv.registerFacilitiesRoutes, srv.registerDashboardRoutes} {
		for _, rt := range register() {
			routes[rt.routeMethod] = rt.permission
		}
	}
	tests := []struct {
		pattern string
		screen  permissions.Screen
		action  permissions.Action
	}{
		{"POST /api/facilities", permissions.Facilities, permissions.Add},
		{"PATCH /api/facilities/{id}", permissions.Facilities, permissions.Edit},
		{"GET /api/facilities/{id}/delete-check", permissions.Facilities, permissions.Delete},
		{"DELETE /api/facilities/{id}", permissions.Facilities, permissions.Delete},
		{"GET /api/department-metrics/knowledge-center", permissions.KnowledgeCenterInsights, permissions.View},
		{"GET /api/department-metrics", permissions.PlatformInsights, permissions.View},
		{"GET /api/department-metrics/login-trend", permissions.PlatformInsights, permissions.View},
		{"GET /api/department-metrics/facility-comparison", permissions.PlatformInsights, permissions.View},
	}
	for _, tt := range tests {
		t.Run(tt.pattern, func(t *testing.T) {
			got, ok := routes[tt.pattern]
			require.True(t, ok, "no route")
			require.NotNil(t, got, "no screen")
			assert.Equal(t, routePermission{screens: []permissions.Screen{tt.screen}, action: tt.action}, *got)
		})
	}
	t.Run("the facility picker stays open", func(t *testing.T) {
		assert.Nil(t, routes["GET /api/facilities"])
	})

	srv.register(srv.registerFacilitiesRoutes)
	office := createAdminLocation(t, srv, "Central Office")
	officeAdmin := createTestUser(t, srv, "officeadmin", models.FacilityAdmin, office)
	claims := Claims{UserID: officeAdmin.ID, Role: models.FacilityAdmin, FacilityID: office, LocationType: models.AdminLocation,
		Permissions: map[permissions.Screen]permissions.Grant{permissions.Facilities: {Add: true}}, EnforcedScreens: permissions.All}
	rec := httptest.NewRecorder()
	srv.Mux.ServeHTTP(rec, featureControlRequest(t, http.MethodPatch, "/api/facilities/"+strconv.Itoa(int(office)), `{"name":"Renamed"}`, claims))
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"screen":"facilities","action":"edit"`)
}
