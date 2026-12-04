package handlers

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/UnlockedLabs/unlocked-contracts/identity"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPlatProProxyForwardsWithServiceCredentials(t *testing.T) {
	var got *http.Request
	var gotBody string
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		b, _ := io.ReadAll(r.Body)
		gotBody = string(b)
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte("service body"))
	}))
	t.Cleanup(service.Close)
	proxy, err := newPlatProProxy(service.URL, "platpro-secret")
	require.NoError(t, err)

	req := httptest.NewRequest(http.MethodPut, "/api/platform-provider/subscriptions?provider_id=4", strings.NewReader("payload"))
	req.Header.Set("Cookie", "ory_kratos_session=abc")
	req.Header.Set("Authorization", "Bearer the-browsers-own")
	req.Header.Set(identity.ClaimsHeader, `{"user_id":999,"role":"system_admin"}`)
	req = req.WithContext(identity.NewContext(req.Context(), &identity.Claims{UserID: 3, FacilityID: 2, Role: "facility_admin"}))
	w := httptest.NewRecorder()
	proxy.ServeHTTP(w, req)

	assert.Equal(t, http.StatusAccepted, w.Code)
	assert.Equal(t, "service body", w.Body.String())
	require.NotNil(t, got)
	assert.Equal(t, "/api/platform-provider/subscriptions", got.URL.Path)
	assert.Equal(t, "provider_id=4", got.URL.RawQuery)
	assert.Equal(t, http.MethodPut, got.Method)
	assert.Equal(t, "payload", gotBody)
	assert.Equal(t, "Bearer platpro-secret", got.Header.Get("Authorization"))
	assert.Empty(t, got.Header.Get("Cookie"))
	claims, ok := identity.ClaimsFromRequest(got)
	require.True(t, ok)
	assert.Equal(t, uint(3), claims.UserID, "claims come from core's session check, not from the browser")
	assert.Equal(t, "facility_admin", string(claims.Role))
}

func TestPlatProProxyServiceDown(t *testing.T) {
	service := httptest.NewServer(http.NotFoundHandler())
	url := service.URL
	service.Close()
	proxy, err := newPlatProProxy(url, "platpro-secret")
	require.NoError(t, err)
	w := httptest.NewRecorder()
	proxy.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/platform-provider/status", nil))
	assert.Equal(t, http.StatusBadGateway, w.Code)
	assert.NotContains(t, w.Body.String(), "platpro-secret")
}
