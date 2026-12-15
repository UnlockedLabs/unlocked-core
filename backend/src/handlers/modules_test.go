package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/models"
	"github.com/UnlockedLabs/unlocked-core/backend/src/modules/module"

	"github.com/UnlockedLabs/unlocked-contracts/coreapi"
	"github.com/UnlockedLabs/unlocked-contracts/identity"
	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	programsapi "github.com/UnlockedLabs/unlocked-contracts/programs"
	"github.com/UnlockedLabs/unlocked-contracts/users"
	ory "github.com/ory/kratos-client-go"
	"github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// A module route's access level must get the same checks as core's own
// routes, through the real middleware.
func TestModuleRouterAccess(t *testing.T) {
	srv := newTestingServer()
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	router := moduleRouter{srv}
	levels := map[module.AccessLevel]string{
		module.AnyUser:     "/api/test-module/any-user",
		module.Admin:       "/api/test-module/admin",
		module.DeptAdmin:   "/api/test-module/dept-admin",
		module.SystemAdmin: "/api/test-module/system-admin",
	}
	for level, path := range levels {
		router.Handle(module.Route{Pattern: "GET " + path, Handler: ok, Access: level})
	}
	router.Handle(module.Route{Pattern: "GET /api/test-module/feature", Handler: ok, Features: []models.FeatureAccess{models.OpenContentAccess}})

	allowed, denied := http.StatusOK, http.StatusUnauthorized
	tests := []struct {
		role models.UserRole
		want map[module.AccessLevel]int
	}{
		{models.Student, map[module.AccessLevel]int{module.AnyUser: allowed, module.Admin: denied, module.DeptAdmin: denied, module.SystemAdmin: denied}},
		{models.FacilityAdmin, map[module.AccessLevel]int{module.AnyUser: allowed, module.Admin: allowed, module.DeptAdmin: denied, module.SystemAdmin: denied}},
		{models.DepartmentAdmin, map[module.AccessLevel]int{module.AnyUser: allowed, module.Admin: allowed, module.DeptAdmin: allowed, module.SystemAdmin: denied}},
		{models.SystemAdmin, map[module.AccessLevel]int{module.AnyUser: allowed, module.Admin: allowed, module.DeptAdmin: allowed, module.SystemAdmin: allowed}},
	}
	for _, tt := range tests {
		for level, path := range levels {
			t.Run(fmt.Sprintf("%s on %s", tt.role, path), func(t *testing.T) {
				w := httptest.NewRecorder()
				srv.Mux.ServeHTTP(w, requestAs(t, path, Claims{UserID: 1, FacilityID: 1, Role: tt.role}))
				assert.Equal(t, tt.want[level], w.Code, w.Body.String())
			})
		}
	}

	t.Run("a route's features are still checked", func(t *testing.T) {
		w := httptest.NewRecorder()
		srv.Mux.ServeHTTP(w, requestAs(t, "/api/test-module/feature", Claims{UserID: 1, FacilityID: 1, Role: models.SystemAdmin, FeatureAccess: []models.FeatureAccess{}}))
		assert.Equal(t, denied, w.Code, w.Body.String())
	})
}

// A module route that names a screen needs the caller's groups to allow its
// action there, once the screen is on.
func TestModuleRouterPermission(t *testing.T) {
	srv := newTestingServer()
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	moduleRouter{srv}.Handle(module.Route{Pattern: "GET /api/test-module/screen", Handler: ok, Access: module.Admin,
		Screen: permissions.LearningPlatforms, Action: permissions.Edit})
	admin := func(grants map[permissions.Screen]permissions.Grant) Claims {
		return Claims{UserID: 1, FacilityID: 1, Role: models.FacilityAdmin, Permissions: grants, EnforcedScreens: []permissions.Screen{permissions.LearningPlatforms}}
	}
	tests := []struct {
		name   string
		claims Claims
		want   int
	}{
		{"no grant", admin(map[permissions.Screen]permissions.Grant{}), http.StatusForbidden},
		{"View only", admin(map[permissions.Screen]permissions.Grant{permissions.LearningPlatforms: {}}), http.StatusForbidden},
		{"Edit", admin(map[permissions.Screen]permissions.Grant{permissions.LearningPlatforms: {Edit: true}}), http.StatusOK},
		{"screen off", Claims{UserID: 1, FacilityID: 1, Role: models.FacilityAdmin}, http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			srv.Mux.ServeHTTP(w, requestAs(t, "/api/test-module/screen", tt.claims))
			assert.Equal(t, tt.want, w.Code, w.Body.String())
		})
	}
	t.Run("only on admin routes", func(t *testing.T) {
		assert.Panics(t, func() {
			moduleRouter{srv}.Handle(module.Route{Pattern: "GET /api/test-module/any-screen", Handler: ok, Screen: permissions.LearningPlatforms, Action: permissions.View})
		})
	})
}

// A route with a UserParam gets the same check as core's routes for the user
// in their path: the user themself (AnyUser only) and the admins who can see
// that user.
func TestModuleRouterUserParam(t *testing.T) {
	srv := newTestingServer()
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	router := moduleRouter{srv}
	router.Handle(module.Route{Pattern: "GET /api/test-module/users/{id}/self", Handler: ok, UserParam: "id"})
	router.Handle(module.Route{Pattern: "GET /api/test-module/users/{user_id}/admin", Handler: ok, Access: module.Admin, UserParam: "user_id"})

	north, south := createTestFacility(t, srv, "North"), createTestFacility(t, srv, "South")
	resident := createTestUser(t, srv, "resident", models.Student, north)
	neighbor := createTestUser(t, srv, "neighbor", models.Student, north)
	southResident := createTestUser(t, srv, "southres", models.Student, south)
	as := func(u *models.User) Claims { return Claims{UserID: u.ID, Role: u.Role, FacilityID: u.FacilityID} }
	facAdmin := as(createTestUser(t, srv, "facadmin", models.FacilityAdmin, north))
	deptAdmin := as(createTestUser(t, srv, "deptadmin", models.DepartmentAdmin, north))

	allowed, denied := http.StatusOK, http.StatusUnauthorized
	tests := []struct {
		name   string
		route  string
		caller Claims
		user   *models.User
		want   int
	}{
		{"user themself", "self", as(resident), resident, allowed},
		{"another user, same facility", "self", as(resident), neighbor, denied},
		{"another user, other facility", "self", as(resident), southResident, denied},
		{"facility admin, own facility", "self", facAdmin, resident, allowed},
		{"facility admin, other facility", "self", facAdmin, southResident, denied},
		{"department admin, any facility", "self", deptAdmin, southResident, allowed},
		{"admin route, user themself", "admin", as(resident), resident, denied},
		{"admin route, facility admin, own facility", "admin", facAdmin, resident, allowed},
		{"admin route, facility admin, other facility", "admin", facAdmin, southResident, denied},
		{"admin route, department admin, any facility", "admin", deptAdmin, southResident, allowed},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			path := fmt.Sprintf("/api/test-module/users/%d/%s", tt.user.ID, tt.route)
			srv.Mux.ServeHTTP(w, requestAs(t, path, tt.caller))
			assert.Equal(t, tt.want, w.Code, w.Body.String())
		})
	}
}

// A UserParam that can't be checked stops startup.
func TestModuleRouterUserParamPanics(t *testing.T) {
	ok := http.NotFoundHandler()
	tests := []struct {
		name  string
		route module.Route
	}{
		{"department admins", module.Route{Pattern: "GET /api/test-module/{id}", Handler: ok, Access: module.DeptAdmin, UserParam: "id"}},
		{"system admins", module.Route{Pattern: "GET /api/test-module/{id}", Handler: ok, Access: module.SystemAdmin, UserParam: "id"}},
		{"not in the path", module.Route{Pattern: "GET /api/test-module/{user_id}", Handler: ok, UserParam: "id"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			router := moduleRouter{newTestingServer()}
			assert.Panics(t, func() { router.Handle(tt.route) })
		})
	}
}

// A route's Allow sees the request and the caller, and the caller must pass it
// as well as the route's access level, UserParam and features.
func TestModuleRouterAllow(t *testing.T) {
	srv := newTestingServer()
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	north, south := createTestFacility(t, srv, "North"), createTestFacility(t, srv, "South")
	allow := func(r *http.Request, c *identity.Claims) bool {
		return r.PathValue("class") == "open" && c.FacilityID == north
	}
	router := moduleRouter{srv}
	router.Handle(module.Route{Pattern: "GET /api/test-module/classes/{class}", Handler: ok, Allow: allow})
	router.Handle(module.Route{Pattern: "GET /api/test-module/users/{id}/classes/{class}", Handler: ok, UserParam: "id", Allow: allow})
	router.Handle(module.Route{Pattern: "GET /api/test-module/dept-admin/classes/{class}", Handler: ok, Access: module.DeptAdmin, Allow: allow})
	router.Handle(module.Route{Pattern: "GET /api/test-module/feature/classes/{class}", Handler: ok, Allow: allow, Features: []models.FeatureAccess{models.OpenContentAccess}})

	resident := createTestUser(t, srv, "resident", models.Student, north)
	neighbor := createTestUser(t, srv, "neighbor", models.Student, north)
	southResident := createTestUser(t, srv, "southres", models.Student, south)
	as := func(u *models.User) Claims { return Claims{UserID: u.ID, Role: u.Role, FacilityID: u.FacilityID} }
	facAdmin := as(createTestUser(t, srv, "facadmin", models.FacilityAdmin, north))
	deptAdmin := as(createTestUser(t, srv, "deptadmin", models.DepartmentAdmin, north))
	// The testing server reads nil FeatureAccess as every feature.
	withFeatures := func(c Claims, fs ...models.FeatureAccess) Claims {
		c.FeatureAccess = append([]models.FeatureAccess{}, fs...)
		return c
	}

	allowed, denied := http.StatusOK, http.StatusUnauthorized
	tests := []struct {
		name   string
		path   string
		caller Claims
		want   int
	}{
		{"allowed", "/api/test-module/classes/open", as(resident), allowed},
		{"denied by the path", "/api/test-module/classes/closed", as(resident), denied},
		{"denied by the caller", "/api/test-module/classes/open", as(southResident), denied},
		{"user param and allow pass", fmt.Sprintf("/api/test-module/users/%d/classes/open", resident.ID), as(resident), allowed},
		{"user param fails", fmt.Sprintf("/api/test-module/users/%d/classes/open", neighbor.ID), as(resident), denied},
		{"user param passes, allow fails", fmt.Sprintf("/api/test-module/users/%d/classes/closed", resident.ID), as(resident), denied},
		{"department admin and allow pass", "/api/test-module/dept-admin/classes/open", deptAdmin, allowed},
		{"access level fails", "/api/test-module/dept-admin/classes/open", facAdmin, denied},
		{"access level passes, allow fails", "/api/test-module/dept-admin/classes/closed", deptAdmin, denied},
		{"feature and allow pass", "/api/test-module/feature/classes/open", withFeatures(as(resident), models.OpenContentAccess), allowed},
		{"feature off", "/api/test-module/feature/classes/open", withFeatures(as(resident)), denied},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			srv.Mux.ServeHTTP(w, requestAs(t, tt.path, tt.caller))
			assert.Equal(t, tt.want, w.Code, w.Body.String())
		})
	}

	t.Run("denied with core's response", func(t *testing.T) {
		w := httptest.NewRecorder()
		srv.Mux.ServeHTTP(w, requestAs(t, "/api/test-module/classes/closed", as(resident)))
		assert.Equal(t, denied, w.Code)
		assert.Equal(t, "User is not allowed to view this resource\n", w.Body.String())
	})
}

// An access level core doesn't know stops startup rather than leaving the
// route open.
func TestModuleRouterUnknownAccessPanics(t *testing.T) {
	router := moduleRouter{newTestingServer()}
	assert.Panics(t, func() {
		router.Handle(module.Route{Pattern: "GET /api/test-module/unknown", Handler: http.NotFoundHandler(), Access: module.AccessLevel(99)})
	})
}

// requestAs builds a GET with the claims the testing server's auth middleware
// reads instead of a Kratos session.
func requestAs(t *testing.T, path string, claims Claims) *http.Request {
	t.Helper()
	body, err := json.Marshal(claims)
	require.NoError(t, err)
	r := httptest.NewRequest(http.MethodGet, path, nil)
	r.Header.Set("X-Test-Claims", string(body))
	return r
}

// A module handler sees who is calling as identity.Claims, without core's
// Kratos and password-reset details.
func TestModuleRouterClaims(t *testing.T) {
	srv := newTestingServer()
	var got *identity.Claims
	moduleRouter{srv}.Handle(module.Route{Pattern: "GET /api/test-module/claims", Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, _ = identity.FromContext(r.Context())
	})})

	caller := Claims{
		UserID: 7, Username: "jdoe", Email: "jdoe@example.com", Role: models.Student, FacilityID: 2,
		FacilityName: "North", KratosID: "k-1", FeatureAccess: []models.FeatureAccess{models.OpenContentAccess},
		SessionID: "s-1", DocID: "1001", TimeZone: "America/Chicago",
	}
	srv.Mux.ServeHTTP(httptest.NewRecorder(), requestAs(t, "/api/test-module/claims", caller))

	want := &identity.Claims{
		UserID: 7, Username: "jdoe", Role: models.Student, FacilityID: 2, FacilityName: "North",
		FeatureAccess: []models.FeatureAccess{models.OpenContentAccess}, SessionID: "s-1", TimeZone: "America/Chicago",
	}
	assert.Equal(t, want, got)
}

// A module's log fields and audit action land on the same admin audit log
// line as a core handler's log.add and log.auditDetails, and the module sees
// core's fields, such as the admin, for its own log lines.
func TestModuleRouterLogFields(t *testing.T) {
	srv := newTestingServer()
	var coreFields map[string]any
	moduleRouter{srv}.Handle(module.Route{Pattern: "PUT /api/test-module/audit", Access: module.Admin, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		coreFields = module.LogFields(r.Context())
		module.LogField(r.Context(), "video_id", 9)
		module.AuditAction(r.Context(), "video_featured")
	})})

	oldHooks := logrus.StandardLogger().ReplaceHooks(make(logrus.LevelHooks))
	defer logrus.StandardLogger().ReplaceHooks(oldHooks)
	hook := logtest.NewGlobal()

	r := requestAs(t, "/api/test-module/audit", Claims{UserID: 3, Username: "facadmin", Role: models.FacilityAdmin, FacilityID: 2})
	r.Method = http.MethodPut
	r.Header.Set("X-CSRF-Token", "token")
	r.AddCookie(&http.Cookie{Name: "csrf_token", Value: "token"})
	w := httptest.NewRecorder()
	srv.Mux.ServeHTTP(w, r)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())

	var audit *logrus.Entry
	for _, e := range hook.AllEntries() {
		if e.Data["audit"] == "admin_action" {
			audit = e
		}
	}
	require.NotNil(t, audit, "no admin audit log line")
	assert.Equal(t, "video_featured", audit.Data["action"])
	assert.Equal(t, 9, audit.Data["video_id"])
	assert.Equal(t, uint(3), audit.Data["admin_id"])
	assert.Equal(t, uint(3), coreFields["admin_id"])
	assert.Equal(t, "facadmin", coreFields["username"])
}

func TestCoreUsers(t *testing.T) {
	srv := newTestingServer()
	users := coreUsers{srv}
	north := createTestFacility(t, srv, "North")
	admin := createTestUser(t, srv, "facadmin", models.FacilityAdmin, north)
	ctx := identity.NewContext(context.Background(), &identity.Claims{UserID: admin.ID})

	created, err := users.Create(ctx, coreapi.NewUser{
		Username: "jdoe", NameFirst: "John", NameLast: "Doe", Email: "jdoe@example.com", FacilityID: north, Role: models.Student,
	})
	require.NoError(t, err)
	want := coreapi.User{ID: created.ID, Username: "jdoe", NameFirst: "John", NameLast: "Doe", Email: "jdoe@example.com", FacilityID: north}
	assert.Equal(t, want, created)

	t.Run("create records the caller as the creator", func(t *testing.T) {
		stored, err := srv.Db.GetUserByID(created.ID)
		require.NoError(t, err)
		require.NotNil(t, stored.CreateUserID)
		assert.Equal(t, admin.ID, *stored.CreateUserID)
		assert.Equal(t, models.Student, stored.Role)
	})

	t.Run("create refuses a resident at an A location", func(t *testing.T) {
		office := createAdminLocation(t, srv, "Central Office")
		_, err := users.Create(ctx, coreapi.NewUser{Username: "officeres", NameFirst: "Pat", NameLast: "Lee", FacilityID: office, Role: models.Student})
		assert.Error(t, err)
	})

	// Services create residents only: admins are added on the Admins screen,
	// which checks who is adding them and which groups they get.
	t.Run("create refuses admins", func(t *testing.T) {
		for i, role := range models.AdminRoles {
			username := fmt.Sprintf("svcadmin%d", i)
			_, err := users.Create(ctx, coreapi.NewUser{Username: username, NameFirst: "Pat", NameLast: "Lee", FacilityID: north, Role: role})
			assert.Error(t, err, role)
			var n int64
			require.NoError(t, srv.Db.Model(&models.User{}).Where("username = ?", username).Count(&n).Error)
			assert.Zero(t, n, role)
		}
	})

	t.Run("create rejects an invalid user", func(t *testing.T) {
		_, err := users.Create(ctx, coreapi.NewUser{Username: "no role", FacilityID: north})
		assert.Error(t, err)
	})

	t.Run("get", func(t *testing.T) {
		got, err := users.Get(ctx, created.ID)
		require.NoError(t, err)
		assert.Equal(t, want, got)
	})

	t.Run("get a missing user", func(t *testing.T) {
		_, err := users.Get(ctx, 9999)
		assert.ErrorIs(t, err, coreapi.ErrUserNotFound)
	})

	t.Run("create login", func(t *testing.T) {
		kratos := fakeKratos(t, srv, http.StatusCreated)
		password, err := users.CreateLogin(ctx, created.ID)
		require.NoError(t, err)
		assert.Equal(t, password, kratos.password(t))
		stored, err := srv.Db.GetUserByID(created.ID)
		require.NoError(t, err)
		assert.Equal(t, "kratos-1", models.FormatNullableString(stored.KratosID))
	})

	t.Run("create login recovers from an orphaned identity", func(t *testing.T) {
		require.NoError(t, srv.Db.Model(&models.User{}).Where("id = ?", created.ID).Update("kratos_id", nil).Error)
		kratos := fakeKratos(t, srv, http.StatusCreated)
		kratos.addIdentity("orphan-1", "jdoe")
		password, err := users.CreateLogin(ctx, created.ID)
		require.NoError(t, err)
		assert.Equal(t, password, kratos.password(t))
		assert.Equal(t, "inactive", kratos.identity("orphan-1")["state"])
	})

	t.Run("create login fails when kratos does", func(t *testing.T) {
		require.NoError(t, srv.Db.Model(&models.User{}).Where("id = ?", created.ID).Update("kratos_id", nil).Error)
		fakeKratos(t, srv, http.StatusInternalServerError)
		password, err := users.CreateLogin(ctx, created.ID)
		assert.Error(t, err)
		assert.Empty(t, password)
	})

	t.Run("delete", func(t *testing.T) {
		require.NoError(t, users.Delete(ctx, created.ID))
		_, err := users.Get(ctx, created.ID)
		assert.ErrorIs(t, err, coreapi.ErrUserNotFound)
		assert.Error(t, users.Delete(ctx, created.ID), "already deleted")
	})
}

// kratosFake is a Kratos admin API that answers identity creation with
// createStatus, records the password it is given, and holds the identities
// added with addIdentity. A username held by any identity, active or not,
// answers a create with 409, as Kratos does.
type kratosFake struct {
	mu    sync.Mutex
	body  map[string]any
	ids   map[string]map[string]any
	calls []string
	// hideFromList makes the list route find nothing, though the identity
	// still holds its username.
	hideFromList bool
	// pause, when set by holdFirstCreate, stops the first create after the
	// identity exists and before the answer is sent.
	pause *createPause
	made  int
}

type createPause struct {
	entered chan struct{}
	release chan struct{}
	used    bool
}

// holdFirstCreate makes the first successful create wait: entered closes once
// the identity exists, and the answer is sent after release is called.
func (k *kratosFake) holdFirstCreate() (entered <-chan struct{}, release func()) {
	p := &createPause{entered: make(chan struct{}), release: make(chan struct{})}
	k.mu.Lock()
	k.pause = p
	k.mu.Unlock()
	return p.entered, func() { close(p.release) }
}

func (k *kratosFake) create(username string) map[string]any {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.made++
	id := fmt.Sprintf("kratos-%d", k.made)
	k.ids[id] = map[string]any{
		"id": id, "schema_id": "default", "schema_url": "http://kratos.test/schema", "state": "active",
		"traits": map[string]any{"username": username},
	}
	return k.ids[id]
}

func (k *kratosFake) waitIfPaused() {
	k.mu.Lock()
	p := k.pause
	first := p != nil && !p.used
	if first {
		p.used = true
	}
	k.mu.Unlock()
	if first {
		close(p.entered)
		<-p.release
	}
}

func (k *kratosFake) password(t *testing.T) string {
	t.Helper()
	k.mu.Lock()
	defer k.mu.Unlock()
	creds, _ := k.body["credentials"].(map[string]any)
	pw, _ := creds["password"].(map[string]any)
	config, _ := pw["config"].(map[string]any)
	password, _ := config["password"].(string)
	require.NotEmpty(t, password, "kratos was never given a password")
	return password
}

func (k *kratosFake) addIdentity(id, username string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.ids[id] = map[string]any{
		"id": id, "schema_id": "default", "schema_url": "http://kratos.test/schema", "state": "active",
		"traits": map[string]any{"username": username, "role": "student"},
	}
}

func (k *kratosFake) identity(id string) map[string]any {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.ids[id]
}

func (k *kratosFake) record(call string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.calls = append(k.calls, call)
}

func (k *kratosFake) holds(username string) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	for _, ident := range k.ids {
		traits, _ := ident["traits"].(map[string]any)
		if name, _ := traits["username"].(string); strings.EqualFold(name, username) {
			return true
		}
	}
	return false
}

// fakeKratos points srv at a fake Kratos for the rest of the test.
func fakeKratos(t *testing.T, srv *Server, createStatus int) *kratosFake {
	t.Helper()
	k := &kratosFake{ids: map[string]map[string]any{}}
	identity := `{"id":"kratos-1","schema_id":"default","schema_url":"http://kratos.test/schema","traits":{}}`
	writeJSON := func(w http.ResponseWriter, status int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(v)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /admin/identities", func(w http.ResponseWriter, r *http.Request) {
		k.record("POST /admin/identities")
		var body struct {
			Traits struct {
				Username string `json:"username"`
			} `json:"traits"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if k.holds(body.Traits.Username) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": map[string]any{"code": 409, "message": "Conflict"}})
			return
		}
		if createStatus != http.StatusCreated {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(createStatus)
			_, _ = w.Write([]byte(identity))
			return
		}
		created := k.create(body.Traits.Username)
		k.waitIfPaused()
		writeJSON(w, http.StatusCreated, created)
	})
	mux.HandleFunc("GET /admin/identities", func(w http.ResponseWriter, r *http.Request) {
		k.record("GET /admin/identities")
		want := r.URL.Query().Get("credentials_identifier")
		found := []map[string]any{}
		k.mu.Lock()
		for _, ident := range k.ids {
			traits, _ := ident["traits"].(map[string]any)
			if name, _ := traits["username"].(string); (want == "" || strings.EqualFold(name, want)) && !k.hideFromList {
				found = append(found, ident)
			}
		}
		k.mu.Unlock()
		writeJSON(w, http.StatusOK, found)
	})
	mux.HandleFunc("GET /admin/identities/{id}", func(w http.ResponseWriter, r *http.Request) {
		if ident := k.identity(r.PathValue("id")); ident != nil {
			writeJSON(w, http.StatusOK, ident)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(identity))
	})
	mux.HandleFunc("PUT /admin/identities/{id}", func(w http.ResponseWriter, r *http.Request) {
		k.record("PUT /admin/identities/" + r.PathValue("id"))
		k.mu.Lock()
		defer k.mu.Unlock()
		_ = json.NewDecoder(r.Body).Decode(&k.body)
		if ident := k.ids[r.PathValue("id")]; ident != nil {
			ident["traits"] = k.body["traits"]
			ident["state"] = k.body["state"]
			writeJSON(w, http.StatusOK, ident)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(identity))
	})
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	t.Setenv("KRATOS_ADMIN_URL", ts.URL)
	cfg := ory.NewConfiguration()
	cfg.Servers = ory.ServerConfigurations{{URL: ts.URL}}
	srv.OryClient = ory.NewAPIClient(cfg)
	srv.Client = ts.Client()
	return k
}

func createTestFacility(t *testing.T, srv *Server, name string) uint {
	t.Helper()
	f := &models.Facility{Name: name, Timezone: "America/Chicago"}
	require.NoError(t, srv.Db.CreateFacility(f))
	return f.ID
}

// setStatewideDefaults turns on by default exactly the features named, and
// every other feature off.
func setStatewideDefaults(t *testing.T, srv *Server, on ...models.FeatureAccess) {
	t.Helper()
	require.NoError(t, srv.Db.Model(&models.FeatureFlags{}).Where("1 = 1").Update("default_enabled", false).Error)
	require.NoError(t, srv.Db.Model(&models.FeatureFlags{}).Where("name IN ?", on).Update("default_enabled", true).Error)
}

func createTestUser(t *testing.T, srv *Server, username string, role models.UserRole, facilityID uint) *models.User {
	t.Helper()
	u := &models.User{Username: username, NameFirst: "Test", NameLast: "User", Email: username + "@example.com", Role: role, FacilityID: facilityID}
	require.NoError(t, srv.Db.CreateUser(u))
	return u
}

// The Provider Platforms service reaches core's users and live providers over
// /internal/v1/core with the service token, and nothing else gets in.
func TestInternalCoreAPI(t *testing.T) {
	t.Setenv("PROVIDER_PLATFORMS_TOKEN", "s3cret")
	srv := newTestingServer()
	srv.registerInternalRoutes()
	core := httptest.NewServer(srv.Mux)
	t.Cleanup(core.Close)
	north := createTestFacility(t, srv, "North")
	admin := createTestUser(t, srv, "facadmin", models.FacilityAdmin, north)

	t.Run("a user comes back", func(t *testing.T) {
		got, err := coreapi.NewUsersClient(core.URL, "s3cret", nil).Get(context.Background(), admin.ID)
		require.NoError(t, err)
		assert.Equal(t, admin.Username, got.Username)
	})
	t.Run("a missing user is ErrUserNotFound", func(t *testing.T) {
		_, err := coreapi.NewUsersClient(core.URL, "s3cret", nil).Get(context.Background(), 9999)
		assert.ErrorIs(t, err, coreapi.ErrUserNotFound)
	})
	t.Run("only a student can be created", func(t *testing.T) {
		_, err := coreapi.NewUsersClient(core.URL, "s3cret", nil).Create(context.Background(), coreapi.NewUser{
			Username: "sneaky", FacilityID: north, Role: users.SystemAdmin,
		})
		assert.Error(t, err)
		_, err = srv.Db.GetUserByUsername("sneaky")
		assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	})
	t.Run("the wrong token is rejected", func(t *testing.T) {
		_, err := coreapi.NewUsersClient(core.URL, "wrong", nil).Get(context.Background(), admin.ID)
		assert.Error(t, err)
	})
	t.Run("live provider questions go to Programs", func(t *testing.T) {
		progs := &livePrograms{users: []coreapi.ProviderUser{{Username: "ee.jdoe", ExternalUserID: "8001"}}}
		srv.programs = progs
		live := coreapi.NewLiveProvidersClient(core.URL, "s3cret", nil)
		got, ok, err := live.Users(context.Background(), 11)
		require.NoError(t, err)
		assert.True(t, ok)
		assert.Equal(t, progs.users, got)
		live.MappingsChanged(10, admin.ID)
		progs.mu.Lock()
		defer progs.mu.Unlock()
		assert.Equal(t, []uint{11}, progs.asked)
		assert.Equal(t, [][2]uint{{10, admin.ID}}, progs.changed)
	})
}

// livePrograms is Programs' answers about live providers. It records what it
// was asked; any other question panics.
type livePrograms struct {
	programsapi.Programs
	users   []coreapi.ProviderUser
	mu      sync.Mutex
	asked   []uint
	changed [][2]uint
}

func (p *livePrograms) LiveUsers(_ context.Context, providerID uint) ([]coreapi.ProviderUser, bool, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.asked = append(p.asked, providerID)
	return p.users, true, nil
}

func (p *livePrograms) MappingsChanged(providerID, userID uint) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.changed = append(p.changed, [2]uint{providerID, userID})
}
