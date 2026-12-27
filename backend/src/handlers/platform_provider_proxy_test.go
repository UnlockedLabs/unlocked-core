package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/models"
	"github.com/UnlockedLabs/unlocked-core/backend/src/modules/module"

	"github.com/UnlockedLabs/unlocked-contracts/features"
	"github.com/UnlockedLabs/unlocked-contracts/identity"
	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/UnlockedLabs/unlocked-contracts/platformprovider"
	log "github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPlatformProviderProxyForwardsWithServiceCredentials(t *testing.T) {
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
	proxy, err := newPlatformProviderProxy(service.URL, "service-secret")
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
	assert.Equal(t, "Bearer service-secret", got.Header.Get("Authorization"))
	assert.Empty(t, got.Header.Get("Cookie"))
	claims, ok := identity.ClaimsFromRequest(got)
	require.True(t, ok)
	assert.Equal(t, uint(3), claims.UserID, "claims come from core's session check, not from the browser")
	assert.Equal(t, "facility_admin", string(claims.Role))
}

func TestPlatformProviderProxyServiceDown(t *testing.T) {
	service := httptest.NewServer(http.NotFoundHandler())
	url := service.URL
	service.Close()
	proxy, err := newPlatformProviderProxy(url, "service-secret")
	require.NoError(t, err)
	w := httptest.NewRecorder()
	proxy.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/platform-provider/status", nil))
	assert.Equal(t, http.StatusBadGateway, w.Code)
	assert.NotContains(t, w.Body.String(), "service-secret")
}

// TestPlatformProviderProxyBrowserGaveUp checks a request the browser
// canceled isn't logged as the service being unreachable.
func TestPlatformProviderProxyBrowserGaveUp(t *testing.T) {
	service := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(service.Close)
	proxy, err := newPlatformProviderProxy(service.URL, "service-secret")
	require.NoError(t, err)
	var logged bytes.Buffer
	before, level := log.StandardLogger().Out, log.GetLevel()
	log.SetOutput(&logged)
	log.SetLevel(log.DebugLevel)
	t.Cleanup(func() {
		log.SetOutput(before)
		log.SetLevel(level)
	})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := httptest.NewRequest(http.MethodGet, "/api/platform-provider/status", nil).WithContext(ctx)
	w := httptest.NewRecorder()
	proxy.ServeHTTP(w, req)
	assert.Contains(t, logged.String(), "canceled by the browser")
	assert.NotContains(t, logged.String(), "unreachable")
	assert.NotEqual(t, http.StatusBadGateway, w.Code)
}

// TestPlatformProviderRoutesCheckTheCallerBeforeForwarding sends requests through
// core's router, so the session, CSRF, role, screen and Learning Platforms
// feature checks run before anything reaches the service.
func TestPlatformProviderRoutesCheckTheCallerBeforeForwarding(t *testing.T) {
	var forwarded []*http.Request
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		forwarded = append(forwarded, r)
	}))
	t.Cleanup(service.Close)
	// Signed-out requests ask Kratos, which knows no session.
	kratos := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	t.Cleanup(kratos.Close)
	t.Setenv("KRATOS_PUBLIC_URL", kratos.URL)
	t.Setenv("PLATFORM_PROVIDER_URL", service.URL)
	t.Setenv("PLATFORM_PROVIDER_TOKEN", "service-secret")
	srv := newTestingServer()
	srv.Client = kratos.Client()
	srv.registerPlatformProviderRoutes()

	north := createTestFacility(t, srv, "North")
	as := func(u *models.User) *Claims {
		return &Claims{UserID: u.ID, Role: u.Role, FacilityID: u.FacilityID}
	}
	resident := createTestUser(t, srv, "ppresident", models.Student, north)
	student := as(resident)
	facilityAdmin := as(createTestUser(t, srv, "ppfacadmin", models.FacilityAdmin, north))
	systemAdmin := as(createTestUser(t, srv, "ppsysadmin", models.SystemAdmin, north))
	noFeature := *student
	noFeature.FeatureAccess = []models.FeatureAccess{}
	// With the Learning Platforms screen on, only its grant lets an admin in:
	// View reads, Add enrolls, Delete ends access.
	enforced := func(grants map[permissions.Screen]permissions.Grant) *Claims {
		c := *facilityAdmin
		c.Permissions, c.EnforcedScreens = grants, []permissions.Screen{permissions.LearningPlatforms}
		return &c
	}
	noGrant := enforced(map[permissions.Screen]permissions.Grant{})
	readOnly := enforced(map[permissions.Screen]permissions.Grant{permissions.LearningPlatforms: {}})
	enroller := enforced(map[permissions.Screen]permissions.Grant{permissions.LearningPlatforms: {Add: true}})
	call := func(method, path string, claims *Claims, csrf bool) *http.Request {
		r := httptest.NewRequest(method, platformprovider.Prefix+path, strings.NewReader("{}"))
		if claims != nil {
			body, err := json.Marshal(claims)
			require.NoError(t, err)
			r.Header.Set("X-Test-Claims", string(body))
		}
		if csrf {
			r.Header.Set("X-CSRF-Token", "t")
			r.AddCookie(&http.Cookie{Name: "csrf_token", Value: "t"})
		}
		return r
	}
	tests := []struct {
		name   string
		req    *http.Request
		want   int
		caller *Claims
	}{
		{"signed out", call("GET", "my-learning", nil, true), http.StatusUnauthorized, nil},
		{"no CSRF token", call("POST", "providers/1/enroll", facilityAdmin, false), http.StatusForbidden, nil},
		{"Learning Platforms off", call("GET", "my-learning", &noFeature, true), http.StatusUnauthorized, nil},
		{"resident's own page", call("GET", "my-learning", student, true), http.StatusOK, student},
		{"resident opens a course", call("GET", "providers/1/courses/5/launch", student, true), http.StatusOK, student},
		{"resident on Resident Enrollment", call("POST", "providers/1/enroll", student, true), http.StatusUnauthorized, nil},
		{"resident on Platform Setup", call("GET", "platforms", student, true), http.StatusUnauthorized, nil},
		{"facility admin on Resident Enrollment", call("POST", "providers/1/enroll", facilityAdmin, true), http.StatusOK, facilityAdmin},
		{"facility admin dismisses a failed operation", call("POST", "providers/1/operations/7/dismiss", facilityAdmin, true), http.StatusOK, facilityAdmin},
		{"no Learning Platforms grant reads Resident Enrollment", call("GET", "institution", noGrant, true), http.StatusForbidden, nil},
		{"Read Only admin reads Resident Enrollment", call("GET", "institution", readOnly, true), http.StatusOK, readOnly},
		{"Read Only admin builds the review", call("POST", "providers/1/access/review", readOnly, true), http.StatusOK, readOnly},
		{"Read Only admin enrolls", call("POST", "providers/1/enroll", readOnly, true), http.StatusForbidden, nil},
		{"Read Only admin ends access", call("POST", "providers/1/residents/9/end-access", readOnly, true), http.StatusForbidden, nil},
		{"admin with Add enrolls", call("POST", "providers/1/enroll", enroller, true), http.StatusOK, enroller},
		{"admin with Add ends access", call("POST", "providers/1/residents/9/end-access", enroller, true), http.StatusForbidden, nil},
		{"admin with Add approves a course", call("PATCH", "providers/1/courses/5/approval", enroller, true), http.StatusForbidden, nil},
		{"facility admin on Platform Setup", call("PUT", "subscriptions", facilityAdmin, true), http.StatusUnauthorized, nil},
		{"facility admin maps a school", call("PUT", "providers/2/facility-org-units", facilityAdmin, true), http.StatusUnauthorized, nil},
		{"facility admin on a route core doesn't list", call("GET", "something-new", facilityAdmin, true), http.StatusUnauthorized, nil},
		{"system admin on Platform Setup", call("PUT", "subscriptions", systemAdmin, true), http.StatusOK, systemAdmin},
		{"system admin on a route core doesn't list", call("GET", "something-new", systemAdmin, true), http.StatusOK, systemAdmin},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			forwarded = nil
			w := httptest.NewRecorder()
			srv.Mux.ServeHTTP(w, tt.req)
			assert.Equal(t, tt.want, w.Code, w.Body.String())
			if tt.want != http.StatusOK {
				assert.Empty(t, forwarded, "a refused request must not reach the service")
				return
			}
			require.Len(t, forwarded, 1)
			assert.Equal(t, tt.req.URL.Path, forwarded[0].URL.Path)
			claims, ok := identity.ClaimsFromRequest(forwarded[0])
			require.True(t, ok)
			assert.Equal(t, tt.caller.UserID, claims.UserID)
			assert.Equal(t, string(tt.caller.Role), string(claims.Role))
		})
	}
}

func TestPlatformProviderRoutesFollowTheContractsTable(t *testing.T) {
	routes := platformProviderRoutes(http.NotFoundHandler())

	require.Len(t, routes, len(platformprovider.Routes))
	want := map[platformprovider.Access]module.AccessLevel{
		platformprovider.SystemAdmin: module.SystemAdmin,
		platformprovider.Admin:       module.Admin,
		platformprovider.AnyUser:     module.AnyUser,
	}
	for i, r := range platformprovider.Routes {
		got := routes[i]
		assert.Equal(t, r.Pattern, got.Pattern)
		access, ok := want[r.Access]
		require.True(t, ok, "%s: unhandled access %q", r.Pattern, r.Access)
		assert.Equal(t, access, got.Access, r.Pattern)
		assert.Equal(t, []features.Access{features.ProviderPlatforms}, got.Features, r.Pattern)
		assert.Equal(t, r.Screen, got.Screen, r.Pattern)
		assert.Equal(t, r.Action, got.Action, r.Pattern)
	}
}
