package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// featureControlRequest is requestAs with a method, a JSON body and a valid
// CSRF token, so a refusal can only come from the role check.
func featureControlRequest(t *testing.T, method, path, body string, claims Claims) *http.Request {
	t.Helper()
	c, err := json.Marshal(claims)
	require.NoError(t, err)
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("X-Test-Claims", string(c))
	r.Header.Set("X-CSRF-Token", "token")
	r.AddCookie(&http.Cookie{Name: "csrf_token", Value: "token"})
	return r
}

// Feature Control is for system admins only (EN-348): every other role is
// refused by the API itself, reads and writes, and a refused write changes
// nothing.
func TestFeatureControlIsSystemAdminOnly(t *testing.T) {
	srv := newTestingServer()
	srv.register(srv.registerFacilityFeatureAccessRoutes)
	north := createTestFacility(t, srv, "North")
	before, err := srv.Db.GetFacilityFeatureAccess(north)
	require.NoError(t, err)
	require.Contains(t, before, models.OpenContentAccess, "the test turns open content off, so it must start on")

	routes := []struct{ method, path, body string }{
		{http.MethodGet, "/api/features", ""},
		{http.MethodGet, "/api/facilities/features", ""},
		{http.MethodGet, fmt.Sprintf("/api/facilities/%d/features", north), ""},
		{http.MethodPut, fmt.Sprintf("/api/facilities/%d/features/%s", north, models.OpenContentAccess), `{"enabled": false}`},
		{http.MethodPut, "/api/facilities/features/apply-all", fmt.Sprintf(`{"source_facility_id": %d}`, north)},
	}

	for _, role := range []models.UserRole{models.Student, models.FacilityAdmin, models.DepartmentAdmin} {
		for _, rt := range routes {
			t.Run(fmt.Sprintf("%s refused on %s %s", role, rt.method, rt.path), func(t *testing.T) {
				w := httptest.NewRecorder()
				srv.Mux.ServeHTTP(w, featureControlRequest(t, rt.method, rt.path, rt.body, Claims{UserID: 1, FacilityID: north, Role: role}))
				assert.Equal(t, http.StatusUnauthorized, w.Code, w.Body.String())
			})
		}
	}

	after, err := srv.Db.GetFacilityFeatureAccess(north)
	require.NoError(t, err)
	assert.ElementsMatch(t, before, after, "a refused write must not change any feature")

	for _, rt := range routes {
		t.Run(fmt.Sprintf("system admin allowed on %s %s", rt.method, rt.path), func(t *testing.T) {
			w := httptest.NewRecorder()
			srv.Mux.ServeHTTP(w, featureControlRequest(t, rt.method, rt.path, rt.body, Claims{UserID: 1, Role: models.SystemAdmin}))
			assert.Equal(t, http.StatusOK, w.Code, w.Body.String())
		})
	}

	on, err := srv.Db.GetFacilityFeatureAccess(north)
	require.NoError(t, err)
	assert.NotContains(t, on, models.OpenContentAccess, "the system admin's write took effect")
}
