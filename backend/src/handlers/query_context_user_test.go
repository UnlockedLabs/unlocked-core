package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	"github.com/stretchr/testify/assert"
)

// The acting user is always the session's user, never the one named in the URL.
func TestGetQueryContextIgnoresUserIDParam(t *testing.T) {
	const caller = 7
	callers := map[string]*Claims{
		"resident": {UserID: caller, Role: models.Student, FacilityID: 1},
		"admin":    {UserID: caller, Role: models.SystemAdmin, FacilityID: 1},
	}
	queries := []string{"", "user_id=8", "user_id=8&user_id=9", "user_id=", "user_id=abc", "user_id=-1", "user_id=0", "user_id=%38"}
	srv := &Server{}
	for role, claims := range callers {
		for _, q := range queries {
			t.Run(role+"/"+q, func(t *testing.T) {
				r := httptest.NewRequest(http.MethodGet, "/api/student-calendar?"+q, nil)
				r = r.WithContext(context.WithValue(r.Context(), ClaimsKey, claims))
				qc := srv.getQueryContext(r)
				assert.Equal(t, uint(caller), qc.UserID)
				assert.Equal(t, uint(caller), qc.Ctx.Value(models.UserIDKey))
			})
		}
	}
}
