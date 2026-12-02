package handlers

import (
	"context"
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
