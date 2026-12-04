package handlers

import (
	"fmt"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"

	"github.com/UnlockedLabs/unlocked-core/backend/src/modules/module"

	"github.com/UnlockedLabs/unlocked-contracts/features"
	"github.com/UnlockedLabs/unlocked-contracts/identity"
	log "github.com/sirupsen/logrus"
)

// platProPrefix is the public path of the unlocked-platform-provider service.
const platProPrefix = "/api/platform-provider/"

// registerPlatProRoutes forwards /api/platform-provider/* to the unlocked-platform-provider
// service when PLATFORM_PROVIDER_URL is set. Core stays the public edge: every request
// passes core's session, CSRF and Learning Platforms feature checks, then the
// service gets it with PLATFORM_PROVIDER_TOKEN and the caller's identity claims. The
// service makes its own role decisions from those claims. Without PLATFORM_PROVIDER_URL
// nothing is registered and core behaves as before.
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
	moduleRouter{srv}.Handle(module.Route{
		Pattern:  platProPrefix,
		Handler:  proxy,
		Access:   module.AnyUser,
		Features: []features.Access{features.ProviderPlatforms},
	})
	log.Infof("Forwarding %s* to unlocked-platform-provider at %s", platProPrefix, target)
}

// newPlatProProxy sends requests to the service at target. The browser's cookie
// and Authorization header stop here, and any claims header it sent is
// replaced with the claims core's session check put in the context.
func newPlatProProxy(target, token string) (http.Handler, error) {
	u, err := url.Parse(target)
	if err != nil {
		return nil, fmt.Errorf("parse %q: %w", target, err)
	}
	return &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(u)
			r.Out.Header.Del("Cookie")
			r.Out.Header.Del(identity.ClaimsHeader)
			r.Out.Header.Set("Authorization", "Bearer "+token)
			if claims, ok := identity.FromContext(r.In.Context()); ok {
				if err := identity.SetClaimsHeader(r.Out, claims); err != nil {
					log.Errorf("platpro proxy: claims for the service: %v", err)
				}
			}
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			log.Errorf("unlocked-platform-provider unreachable for %s %s: %v", r.Method, r.URL.Path, err)
			http.Error(w, "platform provider service unavailable", http.StatusBadGateway)
		},
	}, nil
}
