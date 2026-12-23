package handlers

import (
	"net/http"
	"os"

	"github.com/UnlockedLabs/unlocked-core/backend/src/modules/module"

	"github.com/UnlockedLabs/unlocked-contracts/features"
	"github.com/UnlockedLabs/unlocked-contracts/platformprovider"
	log "github.com/sirupsen/logrus"
)

// registerLearningPlatformsRoutes forwards /api/platform-provider/* to the
// unlocked-platform-provider service when PLATFORM_PROVIDER_URL is set. Core
// stays the public edge: every request passes core's session, CSRF, role and
// screen (platformprovider.Routes) and Learning Platforms feature checks, then the
// service gets it with PLATFORM_PROVIDER_TOKEN and the caller's identity
// claims, and checks the role again. Without PLATFORM_PROVIDER_URL nothing is
// registered and core behaves as before.
func (srv *Server) registerLearningPlatformsRoutes() {
	target := os.Getenv("PLATFORM_PROVIDER_URL")
	if target == "" {
		return
	}
	token := os.Getenv("PLATFORM_PROVIDER_TOKEN")
	if token == "" {
		log.Fatal("PLATFORM_PROVIDER_URL is set but PLATFORM_PROVIDER_TOKEN is empty")
	}
	proxy, err := newLearningPlatformsProxy(target, token)
	if err != nil {
		log.Fatalf("PLATFORM_PROVIDER_URL: %v", err)
	}
	for _, rt := range learningPlatformsRoutes(proxy) {
		moduleRouter{srv}.Handle(rt)
	}
	log.Infof("Forwarding %s* to unlocked-platform-provider at %s", platformprovider.Prefix, target)
}

// learningPlatformsRoutes is the contracts' route table as core routes that
// all go to proxy.
func learningPlatformsRoutes(proxy http.Handler) []module.Route {
	routes := make([]module.Route, len(platformprovider.Routes))
	for i, r := range platformprovider.Routes {
		access := module.SystemAdmin
		switch r.Access {
		case platformprovider.Admin:
			access = module.Admin
		case platformprovider.AnyUser:
			access = module.AnyUser
		}
		routes[i] = module.Route{
			Pattern:  r.Pattern,
			Handler:  proxy,
			Access:   access,
			Features: []features.Access{features.ProviderPlatforms},
			Screen:   r.Screen,
			Action:   r.Action,
		}
	}
	return routes
}

// newLearningPlatformsProxy sends requests to the unlocked-platform-provider
// service at target.
func newLearningPlatformsProxy(target, token string) (http.Handler, error) {
	return newServiceProxy("Platform Provider", target, token)
}
