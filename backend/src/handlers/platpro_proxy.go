package handlers

import (
	"net/http"
	"os"

	"github.com/UnlockedLabs/unlocked-core/backend/src/modules/module"

	"github.com/UnlockedLabs/unlocked-contracts/features"
	log "github.com/sirupsen/logrus"
)

// platProPrefix is the public path of the unlocked-platform-provider service.
const platProPrefix = "/api/platform-provider/"

// registerPlatProRoutes forwards /api/platform-provider/* to the unlocked-platform-provider
// service when PLATFORM_PROVIDER_URL is set. Core stays the public edge: every request
// passes core's session, CSRF, role (platProRoutes) and Learning Platforms feature
// checks, then the service gets it with PLATFORM_PROVIDER_TOKEN and the caller's
// identity claims, and checks the role again. Without PLATFORM_PROVIDER_URL nothing
// is registered and core behaves as before.
func (srv *Server) registerPlatProRoutes() {
	target := os.Getenv("PLATFORM_PROVIDER_URL")
	if target == "" {
		return
	}
	token := os.Getenv("PLATFORM_PROVIDER_TOKEN")
	if token == "" {
		log.Fatal("PLATFORM_PROVIDER_URL is set but PLATFORM_PROVIDER_TOKEN is empty")
	}
	proxy, err := newPlatProProxy(target, token)
	if err != nil {
		log.Fatalf("PLATFORM_PROVIDER_URL: %v", err)
	}
	for _, rt := range platProRoutes {
		moduleRouter{srv}.Handle(module.Route{
			Pattern:  rt.pattern,
			Handler:  proxy,
			Access:   rt.access,
			Features: []features.Access{features.ProviderPlatforms},
		})
	}
	log.Infof("Forwarding %s* to unlocked-platform-provider at %s", platProPrefix, target)
}

// platProRoutes is who core lets reach each of the service's routes, before
// the service checks again. Residents reach only their own pages, and admins
// only Resident Enrollment's; anything else, including a route added to the
// service but not here, is for system admins, so a new route is closed until
// it's listed.
var platProRoutes = []struct {
	pattern string
	access  module.AccessLevel
}{
	{platProPrefix, module.SystemAdmin},

	{"GET " + platProPrefix + "status", module.AnyUser},
	{"GET " + platProPrefix + "my-learning", module.AnyUser},
	{"GET " + platProPrefix + "providers/{id}/courses/{course}/launch", module.AnyUser},
	{"GET " + platProPrefix + "providers/{id}/courses/{course}/progress", module.AnyUser},
	{"GET " + platProPrefix + "saml/sso", module.AnyUser},

	{"GET " + platProPrefix + "institution", module.Admin},
	{"GET " + platProPrefix + "providers/{id}/access", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/access/enable", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/access/review", module.Admin},
	{"PUT " + platProPrefix + "providers/{id}/accounts/{account}/link", module.Admin},
	{"PUT " + platProPrefix + "providers/{id}/accounts/{account}/not-resident", module.Admin},
	{"DELETE " + platProPrefix + "providers/{id}/accounts/{account}/not-resident", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/courses", module.Admin},
	{"PATCH " + platProPrefix + "providers/{id}/courses/{course}/approval", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/courses/{course}/resume/{user}", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/enroll", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/operations/{operation}/retry", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/operations/{operation}/dismiss", module.Admin},
	{"POST " + platProPrefix + "providers/{id}/residents/{user}/end-access", module.Admin},
}

// newPlatProProxy sends requests to the unlocked-platform-provider service at
// target.
func newPlatProProxy(target, token string) (http.Handler, error) {
	return newServiceProxy("Platform Provider", target, token)
}
