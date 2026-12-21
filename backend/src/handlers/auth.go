package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/UnlockedLabs/unlocked-contracts/features"
	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/UnlockedLabs/unlocked-core/backend/src/database"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	log "github.com/sirupsen/logrus"
)

const (
	ClaimsKey         contextKey = "claims"
	KratosBrowserFlow string     = "/self-service/login/browser"
	AuthCallbackRoute string     = "/authcallback"
)

type (
	contextKey string
	Claims     struct {
		Username      string                 `json:"username"`
		Email         string                 `json:"email"`
		UserID        uint                   `json:"user_id"`
		PasswordReset bool                   `json:"password_reset"`
		Role          models.UserRole        `json:"role"`
		FacilityID    uint                   `json:"facility_id"`
		FacilityName  string                 `json:"facility_name"`
		KratosID      string                 `json:"kratos_id"`
		FeatureAccess []models.FeatureAccess `json:"feature_access"`
		SessionID     string                 `json:"session_id"`
		DocID         string                 `json:"doc_id"`
		TimeZone      string                 `json:"timezone"`
		// Permissions and EnforcedScreens are identity.Claims' fields of the
		// same names.
		Permissions     map[permissions.Screen]permissions.Grant `json:"permissions"`
		EnforcedScreens []permissions.Screen                     `json:"enforced_screens"`
		// LocationType is the type of the user's own facility.
		LocationType models.LocationType `json:"location_type"`
	}
)

// can reports whether the user's groups let them take action a on screen s, by
// the rule product services use.
func (c *Claims) can(s permissions.Screen, a permissions.Action) bool {
	return c.identityClaims().Can(s, a)
}

// canSwitchFacility reports whether the user sees every facility: system
// admins, and admins at an A location.
func (c *Claims) canSwitchFacility() bool {
	return seesAllFacilities(c.Role, c.LocationType)
}

func seesAllFacilities(role models.UserRole, location models.LocationType) bool {
	if role == models.SystemAdmin || role == models.DepartmentAdmin {
		return true
	}
	return slices.Contains(models.AdminRoles, role) && location == models.AdminLocation
}

func (srv *Server) registerAuthRoutes() []routeDef {
	return []routeDef{
		newRoute("POST /api/reset-password", srv.handleResetPassword),
		newRoute("GET /api/auth", srv.handleCheckAuth),
		/* only use auth middleware, user activity bloats the database + results */
	}
}

func (claims *Claims) getTraits() map[string]any {
	return map[string]any{
		"username":       claims.Username,
		"email":          claims.Email,
		"facility_id":    claims.FacilityID,
		"role":           claims.Role,
		"password_reset": claims.PasswordReset,
		"facility_name":  claims.FacilityName,
		"feature_access": claims.FeatureAccess,
		"doc_id":         claims.DocID,
		"timezone":       claims.TimeZone,
		"location_type":  claims.LocationType,
	}
}

func (claims *Claims) isAdmin() bool {
	return slices.Contains(models.AdminRoles, claims.Role)
}

func (claims *Claims) hasFeatureAccess(axx ...models.FeatureAccess) bool {
	for _, a := range axx {
		if !slices.Contains(claims.FeatureAccess, a) {
			return false
		}
	}
	return true
}

func claimsFromUser(user *models.User) *Claims {
	return &Claims{
		Username:   user.Username,
		UserID:     user.ID,
		Role:       user.Role,
		FacilityID: user.FacilityID,
		KratosID:   models.FormatNullableString(user.KratosID),
		Email:      user.Email,
	}
}

func (s *Server) authMiddleware(next http.Handler, resolver RouteResolver) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fields := log.Fields{"handler": "authMiddleware"}
		var claims *Claims

		if s.testingMode {
			if testClaimsJSON := r.Header.Get("X-Test-Claims"); testClaimsJSON != "" {
				var testClaims Claims
				if err := json.Unmarshal([]byte(testClaimsJSON), &testClaims); err == nil {
					// Omitted feature_access defaults to full access so existing tests
					// that don't care about feature gating are unaffected; a test that
					// wants to assert restricted access must set it explicitly (even to
					// an empty slice), since nil and [] would otherwise be indistinguishable.
					if testClaims.FeatureAccess == nil {
						testClaims.FeatureAccess = features.All
					}
					claims = &testClaims
				}
			}
		}

		if claims == nil {
			var hasCookie bool
			var err error
			claims, hasCookie, err = s.validateOrySession(r)
			if err != nil {
				if hasCookie {
					s.clearKratosCookies(w, r)
				}
				log.WithFields(fields).Error("Error validating ory session: ", err)
				s.errorResponse(w, http.StatusUnauthorized, "invalid ory session, please clear your cookies")
				return
			}
		}

		// Add claims to context for authentication
		ctx := context.WithValue(r.Context(), ClaimsKey, claims)
		ctx = context.WithValue(ctx, models.UserIDKey, claims.UserID)

		if err := s.ensureCSRFToken(w, r.WithContext(ctx)); err != nil {
			log.Error("Failed to set CSRF token: ", err)
		}

		if claims.PasswordReset && !isAuthRoute(r) {
			// Logged because this gate was completely silent, and it is not a
			// benign one. Every endpoint the reset page itself calls is exempt
			// via isAuthRoute, so reaching here means something else asked for a
			// route it cannot have yet -- including /api/client-errors, which is
			// not exempt: a crash reported by a resident who still carries
			// password_reset never reaches the log, because the reporter gets
			// this response instead of the handler (client_error_handler.go).
			//
			// Note the status: http.Redirect with StatusOK sends 200 plus a
			// Location header, which no XHR treats as a redirect, so every API
			// call made while this flag is set reads as a successful request with
			// an HTML body. Fixing that is a separate change -- it needs the
			// client to distinguish document navigations from API calls -- but at
			// least the occurrence is now visible.
			log.WithFields(log.Fields{
				"handler":     "authMiddleware",
				"method":      r.Method,
				"path":        r.URL.Path,
				"user_id":     claims.UserID,
				"facility_id": claims.FacilityID,
				"role":        claims.Role,
			}).Warn("password reset required, request redirected to /reset-password")
			http.Redirect(w, r.WithContext(ctx), "/reset-password", http.StatusOK)
			return
		}

		// Call to named or custom resolver by routedef
		if resolver != nil {
			if !resolver(s.Db, r.WithContext(ctx)) {
				log.WithFields(log.Fields{
					"handler":     "authMiddleware",
					"method":      r.Method,
					"path":        r.URL.Path,
					"user_id":     claims.UserID,
					"facility_id": claims.FacilityID,
				}).Warn("route resolver denied access to resource")
				http.Error(w, "User is not allowed to view this resource", http.StatusUnauthorized)
				return
			}
		}

		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *Server) clearKratosCookies(w http.ResponseWriter, r *http.Request) {
	cookies := r.Cookies()
	for _, cookie := range cookies {
		http.SetCookie(w, &http.Cookie{
			Name:    cookie.Name,
			Value:   "",
			Expires: time.Now().Add(-1 * time.Hour),
			Path:    "/",
		})
	}
}

func isAuthRoute(r *http.Request) bool {
	paths := []string{"/api/login", "/api/logout", "/api/reset-password", "/api/auth", "/api/consent/accept", "/api/facilities/1"}
	return slices.Contains(paths, r.URL.Path)
}

func userIsSystemAdmin(r *http.Request) bool {
	return r.Context().Value(ClaimsKey).(*Claims).Role == models.SystemAdmin
}

func (srv *Server) adminMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, ok := r.Context().Value(ClaimsKey).(*Claims)
		if !ok {
			srv.errorResponse(w, http.StatusUnauthorized, "Unauthorized - no claims")
			return
		}
		if !claims.isAdmin() {
			srv.errorResponse(w, http.StatusUnauthorized, "Unauthorized - not admin")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// Auth endpoint that is called from the client before each <AuthenticatedLayout /> is rendered
func (srv *Server) handleCheckAuth(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims, ok := r.Context().Value(ClaimsKey).(*Claims)
	if !ok {
		log.error("No claims found in context")
		return newUnauthorizedServiceError()
	}
	log.add("username", claims.Username)
	log.add("facility_id", claims.FacilityID)
	user, err := srv.Db.GetUserByID(claims.UserID)
	if err != nil { //special case here, kept original flow as Unauthorized is referenced in api.ts file)
		return NewServiceError(err, http.StatusUnauthorized, "Unauthorized")
	}
	traits := claims.getTraits()
	if claims.canSwitchFacility() {
		// if the user can see all the facilities, preload them in the claims so we
		// aren't fetching them repeatedly in every other route loader.
		if _, facilities, err := srv.Db.GetInstitutions(1, 100); err == nil {
			traits["facilities"] = facilities
		}
	} else if !claims.canSwitchFacility() && claims.FacilityID != user.FacilityID {
		// user isn't an admin, and has alternate facility_id in the claims
		log.error("user viewing context for different facility. this should never happen")
		return newUnauthorizedServiceError()
	}
	fac := user.Facility
	if claims.FacilityID != user.FacilityID {
		var alt models.Facility
		if err := srv.Db.
			Model(&models.Facility{}).
			Where("id = ?", claims.FacilityID).
			First(&alt).Error; err == nil {
			fac = &alt
		}
	}
	traits["id"] = user.ID
	traits["session_id"] = claims.SessionID
	traits["kratos_id"] = claims.KratosID
	traits["created_at"] = user.CreatedAt
	traits["name_first"] = user.NameFirst
	traits["name_last"] = user.NameLast
	traits["timezone"] = claims.TimeZone
	traits["facility"] = fac
	traits["permissions"] = claims.Permissions
	traits["enforced_screens"] = claims.EnforcedScreens
	if traits["feature_access"] == nil {
		traits["feature_access"] = []models.FeatureAccess{}
	}
	return writeJsonResponse(w, http.StatusOK, traits)
}

// we pull the ory session cookie, and send request to kratos to validate the user session
func (srv *Server) validateOrySession(r *http.Request) (*Claims, bool, error) {
	fields := log.Fields{"handler": "validateOrySession"}
	request, err := http.NewRequest("GET", os.Getenv("KRATOS_PUBLIC_URL")+"/sessions/whoami", nil)
	if err != nil {
		log.WithFields(fields).Error("Error creating request to ory: ", err)
		return nil, false, err
	}
	var hasCookie bool
	cookie := r.Header.Get("Cookie")
	if strings.Contains(cookie, "ory_kratos_session") {
		hasCookie = true
	}
	request.Header.Add("Cookie", cookie)
	response, err := srv.Client.Do(request)
	if err != nil {
		log.WithFields(fields).Error("Error sending equest to ory: ", err)
		return nil, hasCookie, err
	}
	if response.StatusCode == 200 {
		oryResp := map[string]any{}
		if err := json.NewDecoder(response.Body).Decode(&oryResp); err != nil {
			log.WithFields(fields).Errorln("error decoding body from ory response")
			return nil, hasCookie, err
		}
		defer func() {
			if response.Body.Close() != nil {
				log.WithFields(fields).Errorln("error closing body from ory response")
			}
		}()
		active, ok := oryResp["active"].(bool)
		if !ok {
			log.WithFields(fields).Errorln("error decoding active session from ory response")
			return nil, hasCookie, err
		}
		sessionID, ok := oryResp["id"].(string)
		if !ok {
			return nil, hasCookie, errors.New("ory session ID not found")
		}
		if active {
			identity, ok := oryResp["identity"].(map[string]any)
			if ok {
				kratosID, ok := identity["id"].(string)
				if !ok {
					log.WithFields(fields).Errorln("error parsing ID from ory response")
					return nil, hasCookie, err
				}
				claims, err := srv.claimsForKratosID(kratosID)
				if errors.Is(err, errUserDeactivated) {
					log.Error("User is deactivated, cannot access auth endpoint")
					return &Claims{}, false, newBadRequestServiceError(err, "Account deactivated. Contact the facility administrator for support.")
				}
				if err != nil {
					fields["error"] = err.Error()
					fields["kratos_id"] = kratosID
					log.WithFields(fields).Errorln("error fetching user found from kratos session")
					return nil, hasCookie, err
				}
				traits, ok := identity["traits"].(map[string]any)
				if !ok {
					return nil, hasCookie, errors.New("invalid identity traits")
				}
				fields["user_id"] = claims.UserID
				log.WithFields(fields).Trace("found user from ory session")

				passReset, ok := traits["password_reset"].(bool)
				if !ok {
					passReset = true
				}
				claims.PasswordReset = passReset
				claims.SessionID = sessionID
				traitsRole, ok := traits["role"].(string)
				if !ok || string(claims.Role) != traitsRole {
					err := srv.updateUserTraitsInKratos(claims)
					if err != nil {
						log.WithFields(fields).Errorf("Error updating user traits in kratos: %v", err)
					}
				}
				return claims, hasCookie, nil
			}
		}
	}
	log.WithFields(fields).Error("Ory session not active")
	return nil, hasCookie, errors.New("ory session not active")
}

var errUserDeactivated = errors.New("account deactivated")

// claimsForKratosID builds the claims of the user with this Kratos identity
// from core's database: the user, their facility, and the features on there.
// The session's own details (SessionID, PasswordReset) come from Kratos and
// are left to the caller. Core's login check and /internal/v1/claims both use
// it, so a product service gets the same claims core builds (EN-256).
func (srv *Server) claimsForKratosID(kratosID string) (*Claims, error) {
	var user models.User
	if err := srv.Db.Model(&models.User{}).Preload("Facility").First(&user, "kratos_id = ?", kratosID).Error; err != nil {
		return nil, err
	}
	if user.DeactivatedAt != nil {
		return nil, errUserDeactivated
	}
	featureAccess, err := srv.userFeatures(&user)
	if err != nil {
		log.WithFields(log.Fields{"handler": "claimsForKratosID", "user_id": user.ID}).Errorf("Error resolving facility feature access: %v", err)
		featureAccess = []models.FeatureAccess{}
	}
	// Unlike features, permissions that can't be read fail the request: empty
	// ones would mean no screen is enforced, letting everyone through.
	grants, enforced, err := srv.userPermissions(&user)
	if err != nil {
		return nil, err
	}
	return &Claims{
		Username:        user.Username,
		Email:           user.Email,
		UserID:          user.ID,
		FacilityID:      user.FacilityID,
		FacilityName:    user.Facility.Name,
		KratosID:        kratosID,
		Role:            user.Role,
		FeatureAccess:   featureAccess,
		TimeZone:        user.Facility.Timezone,
		Permissions:     grants,
		EnforcedScreens: enforced,
		LocationType:    user.Facility.LocationType,
	}, nil
}

// userFeatures is the features the user's nav and routes offer: their
// facility's, or for those who see every facility, those on at any
// institution. The user must come with their facility.
func (srv *Server) userFeatures(user *models.User) ([]models.FeatureAccess, error) {
	if !userSeesAllFacilities(user) {
		return srv.Db.GetFacilityFeatureAccess(user.FacilityID)
	}
	byFacility, err := srv.Db.GetInstitutionFeatureAccess()
	if err != nil {
		return nil, err
	}
	var features []models.FeatureAccess
	for _, on := range byFacility {
		features = append(features, on...)
	}
	slices.Sort(features)
	return slices.Compact(features), nil
}

// userPermissions is what the user's groups let them do and which screens'
// permissions are switched on. Only the admins that permissions govern have
// any: system admins and residents get none, and need none.
func (srv *Server) userPermissions(user *models.User) (map[permissions.Screen]permissions.Grant, []permissions.Screen, error) {
	if user.Role == models.SystemAdmin || !slices.Contains(models.AdminRoles, user.Role) {
		return map[permissions.Screen]permissions.Grant{}, []permissions.Screen{}, nil
	}
	rows, err := srv.Db.UserGroupScreens(user.ID)
	if err != nil {
		return nil, nil, err
	}
	enforced, err := srv.Db.EnforcedScreens()
	if err != nil {
		return nil, nil, err
	}
	return models.EffectivePermissions(rows), enforced, nil
}

// setFirstLoginTimezone gives a system admin's location their browser's
// timezone when no one has set a password yet: on a new database, SuperAdmin
// setting up Central Office. The caller only calls it on the password change a
// first login requires.
func setFirstLoginTimezone(tx *database.DB, user *models.User, timezone string) error {
	setBefore, err := tx.AnyAccountHistory(models.SetPassword)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	if setBefore {
		return nil
	}
	if _, err := time.LoadLocation(timezone); err != nil {
		return newBadRequestServiceError(err, "Invalid timezone")
	}
	if err := tx.SetFacilityTimezone(user.FacilityID, timezone); err != nil {
		return newDatabaseServiceError(err)
	}
	return nil
}

type ResetPasswordRequest struct {
	Password string `json:"password"`
	Confirm  string `json:"confirm"`
	// Timezone is the browser's. It sets Central Office's timezone on
	// SuperAdmin's first login and is ignored after that.
	Timezone string `json:"timezone"`
}

func (srv *Server) handleResetPassword(w http.ResponseWriter, r *http.Request, log sLog) error {
	log.info("Handling password reset request", r.URL.Path)
	claims := r.Context().Value(ClaimsKey).(*Claims)
	form := ResetPasswordRequest{}
	if err := json.NewDecoder(r.Body).Decode(&form); err != nil {
		log.error("Parsing form failed, using JSON" + err.Error())
	}
	if form.Password != form.Confirm {
		return newBadRequestServiceError(errors.New("passwords do not match"), "passwords do not match")
	}
	if !validatePassword(form.Password) {
		return newBadRequestServiceError(errors.New("password not formatted correclty"), "Password must be at least 8 characters long and contain a number")
	}
	tx := srv.Db.Begin()
	user, err := srv.Db.GetUserByID(claims.UserID)
	log.add("user_id", claims.UserID)
	if err != nil {
		tx.Rollback()
		return newDatabaseServiceError(err)
	}
	log.add("username_to_reset", user.Username)
	if user.Role == models.SystemAdmin && claims.PasswordReset && strings.TrimSpace(form.Timezone) != "" {
		if err := setFirstLoginTimezone(database.NewDB(tx), user, form.Timezone); err != nil {
			tx.Rollback()
			return err
		}
	}
	claims = claimsFromUser(user)
	if err := srv.handleUpdatePasswordKratos(claims, form.Password, false); err != nil {
		tx.Rollback()
		return newInternalServerServiceError(err, "error updating password in kratos")
	}
	if err := tx.Commit().Error; err != nil {
		return newInternalServerServiceError(err, "Transaction commit failed")
	}
	resp := map[string]string{}
	resp["redirect_to"] = AuthCallbackRoute
	setPassword := models.NewUserAccountHistory(claims.UserID, models.SetPassword, nil, nil, nil)
	if err := srv.Db.InsertUserAccountHistoryAction(r.Context(), setPassword); err != nil {
		return newCreateRequestServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, resp)
}

func validatePassword(pass string) bool {
	if len(pass) < 8 || !strings.ContainsAny(pass, "12345678910") {
		return false
	}
	return true
}
