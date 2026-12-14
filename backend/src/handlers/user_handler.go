package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/UnlockedLabs/unlocked-core/backend/src"
	"github.com/UnlockedLabs/unlocked-core/backend/src/database"
	"github.com/UnlockedLabs/unlocked-core/backend/src/jasper"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	programsapi "github.com/UnlockedLabs/unlocked-contracts/programs"
)

// maxDocIDLen matches the users.doc_id column (VARCHAR(32), migration 00042).
// Without this bound an over-long value from a non-browser client reaches
// Postgres and fails as a 22001 (500) instead of a 400.
const maxDocIDLen = 32

// A taken resident ID is a 409, so the frontend can show this message on the
// Resident ID field.
func newResidentIDInUseError() serviceError {
	return NewServiceError(errors.New("resident id in use"), http.StatusConflict, "This resident ID is already in use")
}

func (srv *Server) registerUserRoutes() []routeDef {
	resolver := UserRoleResolver("id")
	return []routeDef{
		validatedRoute("GET /api/users/{id}", srv.handleShowUser, resolver),
		validatedRoute("GET /api/users/{id}/notes", srv.handleGetUserNotes, resolver),
		validatedAdminRoute("POST /api/users/{id}/notes", srv.handleCreateUserNote, FacilityAdminResolver("users", "id")),
		/* admin */
		withPermission(newAdminRoute("GET /api/users/stats", srv.handleGetUserStats), permissions.View, permissions.Residents),
		newAdminRoute("GET /api/users", srv.handleIndexUsers),
		newAdminRoute("POST /api/users", srv.handleCreateUser),
		withPermission(newAdminRoute("GET /api/users/resident-verify", srv.handleResidentVerification), permissions.Edit, permissions.Residents),
		withPermission(newDeptAdminRoute("PATCH /api/users/resident-transfer", srv.handleResidentTransfer), permissions.Edit, permissions.Residents),
		validatedAdminRoute("POST /api/users/{id}/student-password", srv.handleResetStudentPassword, ManagedUserResolver("id")),
		validatedAdminRoute("DELETE /api/users/{id}", srv.handleDeleteUser, ManagedUserResolver("id")),
		validatedAdminRoute("PATCH /api/users/{id}", srv.handleUpdateUser, ManagedUserResolver("id")),
		validatedAdminRoute("GET /api/users/{id}/account-history", srv.handleGetUserAccountHistory, resolver),
		withPermission(newAdminRoute("POST /api/users/bulk/upload", srv.handleBulkUpload), permissions.Add, permissions.Residents),
		withPermission(newAdminRoute("POST /api/users/bulk/create", srv.handleBulkCreate), permissions.Add, permissions.Residents),
		newAdminRoute("POST /api/users/bulk/reset-password", srv.handleBulkResetPassword),
		withPermission(newAdminRoute("POST /api/users/bulk/deactivate", srv.handleBulkDeactivateUsers), permissions.Delete, permissions.Residents),
		newAdminRoute("POST /api/users/bulk/delete", srv.handleBulkDeleteUsers),
		validatedAdminRoute("POST /api/users/{id}/deactivate", srv.handleDeactivateUser, ManagedUserResolver("id")),
		validatedAdminRoute("GET /api/users/{id}/usage-report", srv.handleGenerateUsageReportPDF, FacilityAdminResolver("users", "id")),
	}
}

func (srv *Server) handleIndexUsers(w http.ResponseWriter, r *http.Request, log sLog) error {
	role := r.URL.Query().Get("role")
	// Eligible/unmapped resident branches need a concrete facility, so default to
	// home here; the statewide list branch resets to 0 below.
	args := srv.facilityScopedQueryContext(r)
	include := r.URL.Query()["include"]
	var users []models.User
	var err error
	switch {
	case slices.Contains(include, "only_unmapped"):
		if claims := r.Context().Value(ClaimsKey).(*Claims); !claims.can(permissions.LearningPlatforms, permissions.View) {
			return newPermissionDeniedError(permissions.LearningPlatforms, permissions.View)
		}
		providerId := r.URL.Query().Get("provider_id")
		return srv.handleGetUnmappedUsers(w, r, providerId, log)

	case slices.Contains(include, "only_unenrolled"):
		classID, err := strconv.Atoi(r.URL.Query().Get("cohort_id"))
		if err != nil {
			return newInvalidIdServiceError(err, "class ID")
		}
		users, err = srv.residentsForClassFilter(&args, srv.programs.EligibleUserIDs, classID, "users.created_at desc")
		if err != nil {
			log.add("facility_id", args.FacilityID)
			log.add("search", args.Search)
			return newDatabaseServiceError(err)
		}
	case slices.Contains(include, "only_enrolled"):
		classID, err := strconv.Atoi(r.URL.Query().Get("cohort_id"))
		if err != nil {
			return newInvalidIdServiceError(err, "class ID")
		}
		users, err = srv.residentsForClassFilter(&args, srv.programs.EnrolledUserIDs, classID, "users.name_last asc")
		if err != nil {
			log.add("facility_id", args.FacilityID)
			log.add("search", args.Search)
			return newDatabaseServiceError(err)
		}
	default:
		claims := r.Context().Value(ClaimsKey).(*Claims)
		if claims.canSwitchFacility() && r.URL.Query().Get("facility_id") == "" {
			args.FacilityID = 0
		}
		// The resident list needs the Residents screen, or a Reports grant,
		// since exports pick residents from it. The grant itself counts, not
		// can: Reports is often off, which would let everyone through.
		// Anything else can hold admins, so it needs the Admins screen and an
		// admin at Central Office, and lists only the admins the caller may
		// see.
		admins := role != string(models.Student)
		if admins {
			if !claims.can(permissions.SecurityUsers, permissions.View) {
				return newPermissionDeniedError(permissions.SecurityUsers, permissions.View)
			}
			if !claims.canSwitchFacility() {
				return newCentralOfficeOnlyError()
			}
			role = string(claims.adminListRole())
		} else if _, exports := claims.Permissions[permissions.Reports]; !exports && !claims.can(permissions.Residents, permissions.View) {
			return newPermissionDeniedError(permissions.Residents, permissions.View)
		}
		users, err = srv.Db.GetCurrentUsers(&args, role)
		if err != nil {
			log.add("facility_id", args.FacilityID)
			log.add("search", args.Search)
			return newDatabaseServiceError(err)
		}
		if admins {
			rows, err := srv.adminsWithGroups(claims, users)
			if err != nil {
				return err
			}
			return writePaginatedResponse(w, http.StatusOK, rows, args.IntoMeta())
		}
	}
	return writePaginatedResponse(w, http.StatusOK, users, args.IntoMeta())
}

func (srv *Server) handleGetUserStats(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)
	var facilityID *uint
	if fid := r.URL.Query().Get("facility_id"); fid != "" && claims.canSwitchFacility() {
		id, err := strconv.Atoi(fid)
		if err != nil {
			return newInvalidIdServiceError(err, "facility ID")
		}
		ref := uint(id)
		facilityID = &ref
	} else if !claims.canSwitchFacility() {
		facilityID = &claims.FacilityID
	}
	stats, err := srv.Db.GetUserStats(r.Context(), facilityID)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, stats)
}

func (srv *Server) handleGetUnmappedUsers(w http.ResponseWriter, r *http.Request, providerId string, log sLog) error {
	log.add("subhandlerCall", "HandleGetUnmappedUsers")
	args := srv.getQueryContext(r)
	provID, err := strconv.Atoi(providerId)
	if err != nil {
		return newInvalidIdServiceError(err, "provider ID")
	}
	search := r.URL.Query()["search"]
	mappedUserIDs, err := srv.providerPlatforms.MappedUserIDs(r.Context(), uint(provID))
	if err != nil {
		log.add("provider_id", providerId)
		return newDatabaseServiceError(database.NewDBError(err, "error getting mapped users"))
	}
	users, err := srv.Db.GetUnmappedUsers(&args, mappedUserIDs, search)
	if err != nil {
		log.add("provider_id", providerId)
		log.add("facility_id", args.FacilityID)
		return newDatabaseServiceError(err)
	}
	return writePaginatedResponse(w, http.StatusOK, users, args.IntoMeta())
}

// residentsForClassFilter is a page of the users list's residents for one of
// Programs' class filters, which answers with the residents' IDs.
func (srv *Server) residentsForClassFilter(args *models.QueryContext, userIDs func(context.Context, uint) ([]uint, error), classID int, defaultOrder string) ([]models.User, error) {
	ids, err := userIDs(args.Ctx, uint(classID))
	if err != nil {
		return nil, database.NewDBError(err, "error getting users")
	}
	return srv.Db.GetResidentsByIDs(args, ids, defaultOrder)
}

/**
* GET: /api/users/{id}
**/
type UserResponse struct {
	ID            uint                 `json:"id"`
	Username      string               `json:"username"`
	NameFirst     string               `json:"name_first"`
	NameLast      string               `json:"name_last"`
	Email         string               `json:"email"`
	Role          models.UserRole      `json:"role"`
	DocID         *string              `json:"doc_id"`
	DeactivatedAt *time.Time           `json:"deactivated_at,omitempty"`
	Facility      *models.Facility     `json:"facility,omitempty"`
	LoginMetrics  *models.LoginMetrics `json:"login_metrics,omitempty"`
	CreatedAt     time.Time            `json:"created_at"`
	UpdatedAt     time.Time            `json:"updated_at"`
}

func (srv *Server) handleShowUser(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "user ID")
	}
	user, err := srv.Db.GetUserByID(uint(id))
	if err != nil {
		log.add("userId", id)
		return newDatabaseServiceError(err)
	}
	if err := checkViewUser(r.Context().Value(ClaimsKey).(*Claims), user); err != nil {
		return err
	}

	resp := UserResponse{
		ID:            user.ID,
		Username:      user.Username,
		NameFirst:     user.NameFirst,
		NameLast:      user.NameLast,
		Email:         user.Email,
		Role:          user.Role,
		DocID:         user.DocID,
		DeactivatedAt: user.DeactivatedAt,
		Facility:      user.Facility,
		LoginMetrics:  user.LoginMetrics,
		CreatedAt:     user.CreatedAt,
		UpdatedAt:     user.UpdatedAt,
	}
	return writeJsonResponse(w, http.StatusOK, resp)
}

/**
* POST: /api/users
* TODO: transactional
**/
func (srv *Server) handleCreateUser(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)
	reqForm := struct {
		User      models.User `json:"user"`
		Providers []int       `json:"provider_platforms"`
		GroupIDs  []uint      `json:"group_ids"`
	}{}
	err := json.NewDecoder(r.Body).Decode(&reqForm)
	if err != nil {
		return newJSONReqBodyServiceError(err)
	}
	// Only these fields can be sent. Others, such as kratos_id, choose whose
	// login or record this is.
	reqForm.User = models.User{
		Username:   reqForm.User.Username,
		NameFirst:  reqForm.User.NameFirst,
		NameLast:   reqForm.User.NameLast,
		Email:      reqForm.User.Email,
		Role:       reqForm.User.Role,
		FacilityID: reqForm.User.FacilityID,
		DocID:      reqForm.User.DocID,
	}
	if !canCreateUser(claims, reqForm.User.Role) {
		log.add("requested_role", reqForm.User.Role)
		return NewServiceError(errors.New("not allowed to create this role"), http.StatusForbidden, "You can't create a user with this role")
	}
	if reqForm.User.Role == models.Student && !claims.can(permissions.Residents, permissions.Add) {
		return newPermissionDeniedError(permissions.Residents, permissions.Add)
	}
	inGroups := reqForm.User.Role != models.Student && reqForm.User.Role != models.SystemAdmin
	if inGroups {
		if !claims.can(permissions.SecurityUsers, permissions.Add) {
			return newPermissionDeniedError(permissions.SecurityUsers, permissions.Add)
		}
		if len(reqForm.GroupIDs) == 0 {
			return newBadRequestServiceError(errors.New("no groups"), "Choose at least one group")
		}
		if err := srv.checkCanGiveGroups(claims, reqForm.GroupIDs); err != nil {
			return err
		}
	}
	if !claims.canSwitchFacility() {
		// A facility admin can only create users in their own facility.
		reqForm.User.FacilityID = claims.FacilityID
	} else if reqForm.User.FacilityID == 0 {
		return newBadRequestServiceError(nil, "facility selection is required")
	} else if err := srv.requireLocation(reqForm.User.FacilityID); err != nil {
		return err
	}
	invalidUser := validateUser(&reqForm.User)
	if invalidUser != "" {
		return newBadRequestServiceError(errors.New("invalid user"), invalidUser)
	}
	if reqForm.User.Role == models.Student {
		if err := srv.requireInstitution(reqForm.User.FacilityID); err != nil {
			return err
		}
	}

	reqForm.User.DocID = models.NilIfBlank(strings.TrimSpace(models.FormatNullableString(reqForm.User.DocID)))
	if invalidDocID := validateResidentID(reqForm.User.Role, models.FormatNullableString(reqForm.User.DocID)); invalidDocID != "" {
		return newBadRequestServiceError(errors.New("invalid resident id"), invalidDocID)
	}
	log.add("created_username", reqForm.User.Username)
	userNameExists, docExists := srv.Db.UserIdentityExists(reqForm.User.Username, models.FormatNullableString(reqForm.User.DocID))
	if userNameExists {
		return newBadRequestServiceError(err, "Username already exists")
	}
	if docExists {
		return newResidentIDInUseError()
	}
	reqForm.User.Username = stripNonAlphaChars(reqForm.User.Username, isUsernameChar)
	if inGroups {
		log.add("group_ids", reqForm.GroupIDs)
		err = srv.WithUserContext(r).CreateUserInGroups(&reqForm.User, claims.UserID, reqForm.GroupIDs)
	} else {
		err = srv.WithUserContext(r).CreateUser(&reqForm.User)
	}
	if err != nil {
		return permissionServiceError(err)
	}
	if len(reqForm.Providers) > 0 {
		providerIDs := make([]uint, len(reqForm.Providers))
		for i, id := range reqForm.Providers {
			providerIDs[i] = uint(id)
		}
		if err := srv.providerPlatforms.AddUserToProviders(r.Context(), toCoreUser(&reqForm.User), providerIDs); err != nil {
			log.add("provider_ids", reqForm.Providers)
			log.error("Error getting provider platform by id createProviderUserAccount")
			return newDatabaseServiceError(database.NewDBError(err, "provider_platforms not found"))
		}
	}
	tempPw, err := reqForm.User.CreateTempPassword()
	if err != nil {
		return newInternalServerServiceError(err, "Error creating temporary password")
	}
	response := struct {
		TempPassword     string      `json:"temp_password"`
		User             models.User `json:"user"`
		KratosRegistered bool        `json:"kratos_registered"`
	}{
		User:             reqForm.User,
		TempPassword:     tempPw,
		KratosRegistered: true,
	}
	if reqForm.User.Role == models.Student {
		accountCreation := models.NewUserAccountHistory(reqForm.User.ID, models.AccountCreation, &claims.UserID, nil, nil)
		if err := srv.Db.InsertUserAccountHistoryAction(r.Context(), accountCreation); err != nil {
			return newCreateRequestServiceError(err)
		}
		facilityTransfer := models.NewUserAccountHistory(reqForm.User.ID, models.FacilityTransfer, &claims.UserID, nil, &reqForm.User.FacilityID)
		if err := srv.Db.InsertUserAccountHistoryAction(r.Context(), facilityTransfer); err != nil {
			return newCreateRequestServiceError(err)
		}
	}
	if srv.OryClient != nil {
		if err := srv.HandleCreateUserKratosRecovering(reqForm.User.Username, tempPw); err != nil {
			log.infof("Error creating user in kratos: %v", err)
			response.KratosRegistered = false
		}
	}
	if !srv.testingMode {
		// still return 201 because the user has been created,
		// kolibri might not be set up/available
		if err := srv.providerPlatforms.AddUserToKolibri(r.Context(), toCoreUser(&reqForm.User)); err != nil {
			log.add("user_id", reqForm.User.ID)
			log.errorf("error creating user in kolibri: %v", err)
		}
	}
	return writeJsonResponse(w, http.StatusCreated, response)
}

/**
* DELETE: /api/users/{id}
 */
func (srv *Server) handleDeleteUser(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	log.add("user_id", id)
	if err != nil {
		return newInvalidIdServiceError(err, "user ID")
	}
	user, err := srv.Db.GetUserByID(uint(id))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	claims := r.Context().Value(ClaimsKey).(*Claims)
	if err := checkManageUser(claims, user, permissions.Delete); err != nil {
		return err
	}
	log.add("deleted_username", user.Username)
	if err := srv.deleteIdentityInKratos(r.Context(), user.KratosID); err != nil {
		log.add("deleted_kratos_id", user.KratosID)
		return newInternalServerServiceError(err, "error deleting user in kratos")
	}
	if err := srv.WithUserContext(r).DeleteUser(id); err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusNoContent, "User deleted successfully")
}

/**
* PATCH: /api/users/{id}
* NOTE: Method is not configured to update (sync) role and username fields within kratos identity (Traits)
**/
func (srv *Server) handleUpdateUser(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "user ID")
	}
	user := models.User{}
	err = json.NewDecoder(r.Body).Decode(&user)
	if err != nil {
		return newBadRequestServiceError(err, "invalid form data submited")
	}
	toUpdate, err := srv.Db.GetUserByID(uint(id))
	log.add("userId", id)
	if err != nil {
		log.error("Error getting user by ID:" + fmt.Sprintf("%d", id))
		return newDatabaseServiceError(err)
	}
	claims := r.Context().Value(ClaimsKey).(*Claims)
	// Everyone can change their own name and email.
	if toUpdate.ID != claims.UserID {
		if err := checkManageUser(claims, toUpdate, permissions.Edit); err != nil {
			return err
		}
	}
	// Check if user is deactivated
	if toUpdate.DeactivatedAt != nil {
		return newBadRequestServiceError(errors.New("cannot update deactivated user"), "User is deactivated")
	}
	if !strings.EqualFold(toUpdate.Username, user.Username) && user.Username != "" {
		// usernames are immutable, but case-insensitively so (ID-849) — a
		// same-username-different-case submission isn't actually a change.
		return newBadRequestServiceError(errors.New("username cannot be updated"), "username")
	}
	// Only these fields can be changed. UpdateStruct below copies whatever is
	// set, so others, such as role, id and kratos_id, would give more access.
	user = models.User{
		NameFirst:  user.NameFirst,
		NameLast:   user.NameLast,
		Email:      user.Email,
		DocID:      user.DocID,
		FacilityID: user.FacilityID,
	}
	if toUpdate.ID == claims.UserID && user.FacilityID != 0 && user.FacilityID != toUpdate.FacilityID {
		return NewServiceError(errors.New("own location"), http.StatusForbidden, "You can't change your own location")
	}
	// Only admins who see every facility move admins. Residents move only by
	// transfer, which also ends their enrollments.
	if !claims.canSwitchFacility() || toUpdate.Role == models.Student {
		user.FacilityID = toUpdate.FacilityID
	}
	if user.FacilityID != 0 && user.FacilityID != toUpdate.FacilityID {
		if err := srv.requireLocation(user.FacilityID); err != nil {
			return err
		}
	}
	// Casing is fixed at creation; even a same-identity resubmission must not
	// silently re-case the stored value via UpdateStruct below.
	user.Username = toUpdate.Username
	user.DocID = models.NilIfBlank(strings.TrimSpace(models.FormatNullableString(user.DocID)))
	if user.DocID == nil {
		user.DocID = toUpdate.DocID
	}

	if invalidDocID := validateResidentID(toUpdate.Role, models.FormatNullableString(user.DocID)); invalidDocID != "" {
		return newBadRequestServiceError(errors.New("invalid resident id"), invalidDocID)
	}
	// Only a changed ID is checked, so saving a resident with their own ID
	// always works, even one another resident already shares.
	newDocID := models.NormalizeResidentID(models.FormatNullableString(user.DocID))
	if newDocID != "" && newDocID != models.NormalizeResidentID(models.FormatNullableString(toUpdate.DocID)) {
		exists, err := srv.Db.ResidentIDExists(newDocID)
		if err != nil {
			return newDatabaseServiceError(err)
		}
		if exists {
			return newResidentIDInUseError()
		}
	}
	invalidUser := validateUser(&user)
	if invalidUser != "" {
		return newBadRequestServiceError(errors.New("invalid user"), invalidUser)
	}
	models.UpdateStruct(toUpdate, &user)
	err = srv.WithUserContext(r).UpdateUser(toUpdate)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, toUpdate)
}

const resetFailedMessage = "Unable to reset password at this time. Please try again later."

// resetFailed keeps the cause for the log and shows the admin one plain message.
func resetFailed(err error) serviceError {
	return newInternalServerServiceError(err, resetFailedMessage)
}

func (srv *Server) handleResetStudentPassword(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInternalServerServiceError(err, "id")
	}
	response := make(map[string]string)
	user, err := srv.Db.GetUserByID(uint(id))
	if err != nil {
		return resetFailed(err)
	}
	log.add("student.user_id", user.ID)
	if err := srv.checkResetPassword(claims, user); err != nil {
		return err
	}
	lockedStatus, err := srv.Db.IsAccountLocked(user.ID)
	if err != nil {
		return resetFailed(err)
	}
	if lockedStatus.IsLocked {
		log.infof("Resetting failed login attempts for user %d due to password reset", user.ID)
		err = srv.Db.ResetFailedLoginAttempts(user.ID)
		if err != nil {
			return resetFailed(err)
		}
	}
	newPass, err := user.CreateTempPassword()
	if err != nil {
		return resetFailed(err)
	}
	response["temp_password"] = newPass
	response["message"] = "Temporary password assigned"
	if user.KratosID == nil {
		err := srv.HandleCreateUserKratosRecovering(user.Username, newPass)
		if err != nil {
			return resetFailed(err)
		}
	} else {
		claims := claimsFromUser(user)
		claims.PasswordReset = true
		if err := srv.handleUpdatePasswordKratos(claims, newPass, true); err != nil {
			log.add("claims.user_id", claims.UserID)
			return resetFailed(err)
		}
	}
	resetPassword := models.NewUserAccountHistory(user.ID, models.ResetPassword, &claims.UserID, nil, nil)
	if err := srv.Db.InsertUserAccountHistoryAction(r.Context(), resetPassword); err != nil {
		return resetFailed(err)
	}
	return writeJsonResponse(w, http.StatusOK, response)
}

// canManage reports whether the admin may change, reset, deactivate or delete
// user: someone within their reach who can't see more than they can. Only
// system admins manage system admins.
func (claims *Claims) canManage(user *models.User) bool {
	switch {
	case user.Role == models.SystemAdmin:
		return claims.Role == models.SystemAdmin
	case userSeesAllFacilities(user) && !claims.canSwitchFacility():
		return false
	default:
		return claims.canSwitchFacility() || user.FacilityID == claims.FacilityID
	}
}

// adminListRole is which admins the user's admin list shows, as
// GetCurrentUsers names them: system admins see every admin, admins who see
// every facility see every admin but system admins, and others the facility
// admins at their facility.
func (claims *Claims) adminListRole() models.UserRole {
	switch {
	case claims.Role == models.SystemAdmin:
		return models.SystemAdmin
	case claims.canSwitchFacility():
		return models.DepartmentAdmin
	default:
		return models.FacilityAdmin
	}
}

// userSeesAllFacilities reports whether the user can view every facility. The
// user must come with their facility.
func userSeesAllFacilities(user *models.User) bool {
	return seesAllFacilities(user.Role, user.Facility.LocationType)
}

// canCreateUser reports whether currentUser may create a user with this role.
// No one can create a user with more access than their own, and only admins
// who see every facility add admins. Admins are added as facility admins;
// where they work and their groups set what they can do.
func canCreateUser(currentUser *Claims, role models.UserRole) bool {
	switch role {
	case models.Student:
		return currentUser.isAdmin()
	case models.FacilityAdmin:
		return currentUser.canSwitchFacility()
	case models.DepartmentAdmin, models.SystemAdmin:
		return currentUser.Role == models.SystemAdmin
	default:
		return false
	}
}

// checkManageUser refuses action on a resident unless the Residents screen
// allows it, and on an admin account unless the Admins screen does and the
// caller is at Central Office.
func checkManageUser(claims *Claims, user *models.User, action permissions.Action) error {
	if claims.Role == models.SystemAdmin {
		return nil
	}
	if user.Role == models.Student {
		if !claims.can(permissions.Residents, action) {
			return newPermissionDeniedError(permissions.Residents, action)
		}
		return nil
	}
	if !claims.can(permissions.SecurityUsers, action) {
		return newPermissionDeniedError(permissions.SecurityUsers, action)
	}
	if !claims.canSwitchFacility() {
		return newCentralOfficeOnlyError()
	}
	return nil
}

// checkResetPassword refuses a password reset checkManageUser refuses, and one
// for an admin whose groups allow anything the caller's don't: the caller sees
// the temporary password, so could sign in with that access.
func (srv *Server) checkResetPassword(claims *Claims, user *models.User) error {
	if err := checkManageUser(claims, user, permissions.Edit); err != nil {
		return err
	}
	if claims.Role == models.SystemAdmin || user.Role == models.Student {
		return nil
	}
	grants, _, err := srv.userPermissions(user)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	if !models.HoldsAll(claims.Permissions, grants) {
		return NewServiceError(errors.New("admin has more access than the caller"), http.StatusForbidden, "You can't reset the password of an admin with access you don't have")
	}
	return nil
}

// givableGroups reports, for each of these groups, whether the caller holds
// everything it allows, so may give it or take it away.
func (srv *Server) givableGroups(claims *Claims, groupIDs []uint) (map[uint]bool, error) {
	givable := make(map[uint]bool, len(groupIDs))
	if len(groupIDs) == 0 {
		return givable, nil
	}
	rows, err := srv.Db.GroupsScreens(groupIDs)
	if err != nil {
		return nil, permissionServiceError(err)
	}
	byGroup := make(map[uint][]models.PermissionGroupScreen, len(groupIDs))
	for _, row := range rows {
		byGroup[row.GroupID] = append(byGroup[row.GroupID], row)
	}
	for _, id := range groupIDs {
		givable[id] = claims.Role == models.SystemAdmin || models.HoldsAll(claims.Permissions, models.EffectivePermissions(byGroup[id]))
	}
	return givable, nil
}

// adminListRow is an admin in the admin list, their groups, and whether the
// caller may reset their password.
type adminListRow struct {
	models.User
	Groups   []models.GroupName `json:"groups"`
	CanReset bool               `json:"can_reset"`
}

// adminsWithGroups lists each admin with their groups, and marks the admins
// whose password the caller may reset. See checkResetPassword.
func (srv *Server) adminsWithGroups(claims *Claims, admins []models.User) ([]adminListRow, error) {
	ids := make([]uint, len(admins))
	for i, u := range admins {
		ids[i] = u.ID
	}
	groups, err := srv.Db.UsersGroupNames(ids)
	if err != nil {
		return nil, newDatabaseServiceError(err)
	}
	screens, err := srv.Db.UsersGroupScreens(ids)
	if err != nil {
		return nil, newDatabaseServiceError(err)
	}
	rows := make([]adminListRow, len(admins))
	for i := range admins {
		u := &admins[i]
		rows[i] = adminListRow{
			User:     *u,
			Groups:   append([]models.GroupName{}, groups[u.ID]...),
			CanReset: claims.Role == models.SystemAdmin || models.HoldsAll(claims.Permissions, models.EffectivePermissions(screens[u.ID])),
		}
	}
	return rows, nil
}

// checkViewUser refuses viewing another user's account without View on its
// screen: Resident Profile for a resident, Admins for an admin, whose account
// also needs the caller at Central Office.
func checkViewUser(claims *Claims, user *models.User) error {
	if user.ID == claims.UserID {
		return nil
	}
	screen := permissions.SecurityUsers
	if user.Role == models.Student {
		screen = permissions.ResidentProfile
	}
	if !claims.can(screen, permissions.View) {
		return newPermissionDeniedError(screen, permissions.View)
	}
	if user.Role != models.Student && !claims.canSwitchFacility() {
		return newCentralOfficeOnlyError()
	}
	return nil
}

func (srv *Server) checkViewUserByID(r *http.Request, id uint) error {
	user, err := srv.Db.GetUserByID(id)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return checkViewUser(r.Context().Value(ClaimsKey).(*Claims), user)
}

// checkCanGiveGroups refuses unknown groups, and groups that allow something
// the caller's own groups don't, so no one can give more access than they
// have.
func (srv *Server) checkCanGiveGroups(claims *Claims, groupIDs []uint) error {
	rows, err := srv.Db.GroupsScreens(groupIDs)
	if err != nil {
		return permissionServiceError(err)
	}
	if claims.Role == models.SystemAdmin || models.HoldsAll(claims.Permissions, models.EffectivePermissions(rows)) {
		return nil
	}
	return NewServiceError(errors.New("group allows more than the admin holds"), http.StatusForbidden, "You can only give groups whose access you have yourself")
}

func stripNonAlphaChars(str string, keepCharacter func(char rune) bool) string {
	return strings.Map(func(r rune) rune {
		if keepCharacter(r) {
			return r
		}
		return -1
	}, str)
}

func isUsernameChar(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '.'
}

func isNameChar(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsSpace(r) || r == '-' || r == '.'
}

// validateUser returns a message naming the offending field and the exact
// character that broke it, or "" when the user is valid. The message is shown
// to the user verbatim in a toast, so it has to say what to fix (ID-848).
func validateUser(user *models.User) string {
	fields := []struct {
		label     string
		value     string
		isAllowed func(rune) bool
		allowed   string
	}{
		{"Username", user.Username, isUsernameChar, "letters, numbers, and periods"},
		{"First name", user.NameFirst, isNameChar, "letters, spaces, hyphens, and periods"},
		{"Last name", user.NameLast, isNameChar, "letters, spaces, hyphens, and periods"},
	}
	for _, field := range fields {
		for _, char := range field.value {
			if !field.isAllowed(char) {
				return fmt.Sprintf("%s cannot contain %q, please use only %s", field.label, string(char), field.allowed)
			}
		}
	}
	return ""
}

// validateResidentID enforces that residents carry a resident ID (ID-835) so
// records can be correlated with OMS later; the value itself is never verified.
// Scoped to students because admins share models.User and legitimately have
// none. The role is passed in rather than read off the user because PATCH
// bodies omit it — callers must supply the stored role on update.
//
// This deliberately lives at the API boundary and not on the model or in
// db.CreateUser: the provider-sync imports create students with no source for
// an ID and must keep working.
func validateResidentID(role models.UserRole, docID string) string {
	if role != models.Student {
		return ""
	}
	if docID == "" {
		return "Resident ID is required"
	}
	if utf8.RuneCountInString(docID) > maxDocIDLen {
		return fmt.Sprintf("Resident ID must be %d characters or fewer", maxDocIDLen)
	}
	return ""
}

func (srv *Server) handleGetUserAccountHistory(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "user ID")
	}
	if err := srv.checkViewUserByID(r, uint(id)); err != nil {
		return err
	}
	args := srv.getQueryContext(r)
	categories := r.URL.Query()["categories"]
	history, err := srv.Db.GetUserAccountHistory(&args, uint(id), categories)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	var classHistoryIDs []uint
	for _, h := range history {
		if h.ClassHistoryID != nil {
			classHistoryIDs = append(classHistoryIDs, *h.ClassHistoryID)
		}
	}
	times, err := srv.programs.ClassHistoryCreatedAt(r.Context(), classHistoryIDs)
	if err != nil {
		return newDatabaseServiceError(database.NewDBError(err, "error getting user_account_history"))
	}
	// An action that logged a class change shows the change's time, as it did
	// when core joined program_classes_history itself.
	for i, h := range history {
		if h.ClassHistoryID == nil {
			continue
		}
		if t, ok := times[*h.ClassHistoryID]; ok {
			history[i].CreatedAt = &t
		}
	}
	return writePaginatedResponse(w, http.StatusOK, history, args.IntoMeta())
}

func (srv *Server) handleResidentVerification(w http.ResponseWriter, r *http.Request, log sLog) error {
	transferFacilityId, err := strconv.Atoi(r.URL.Query().Get("facility_id"))
	if err != nil {
		return newInvalidIdServiceError(err, "facility ID")
	}
	log.add("trans_facility_id", transferFacilityId)
	userID, err := strconv.Atoi(r.URL.Query().Get("user_id"))
	if err != nil {
		return newInvalidIdServiceError(err, "user ID")
	}
	log.add("user_id", userID)
	docID := r.URL.Query().Get("doc_id")
	ctx := r.Context()
	user, err := srv.Db.GetUserByDocIDAndID(ctx, docID, userID)
	if err != nil {
		return writeJsonResponse(w, http.StatusNotFound, "Resident not found")
	}
	log.add("doc_id", docID)
	programNames, err := srv.programs.TransferConflicts(ctx, user.ID, uint(transferFacilityId))
	if err != nil {
		return writeJsonResponse(w, http.StatusNotFound, "Resident not found")
	}
	transferNotes := struct {
		User            models.User                                    `json:"user"`
		ProgramNames    []programsapi.ResidentTransferProgramConflicts `json:"program_names"`
		TransFacilityID int                                            `json:"trans_facility_id"`
	}{
		User:            *user,
		ProgramNames:    programNames,
		TransFacilityID: transferFacilityId,
	}
	return writeJsonResponse(w, http.StatusOK, transferNotes)
}

// requireLocation refuses a facility that doesn't exist. Nothing in the
// database stops a user being placed at one.
func (srv *Server) requireLocation(facilityID uint) error {
	if _, err := srv.Db.GetFacilityByID(int(facilityID)); err != nil {
		return newDatabaseServiceError(err)
	}
	return nil
}

// requireInstitution refuses a facility that isn't an institution: residents
// belong to institutions, and an A location holds only staff.
func (srv *Server) requireInstitution(facilityID uint) error {
	facility, err := srv.Db.GetFacilityByID(int(facilityID))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	if facility.LocationType != models.Institution {
		return newBadRequestServiceError(nil, "Residents can only be at an institution")
	}
	return nil
}

func (srv *Server) handleResidentTransfer(w http.ResponseWriter, r *http.Request, log sLog) error {
	args := srv.getQueryContext(r)
	var transRequest struct {
		UserID          int `json:"user_id"`
		TransFacilityID int `json:"trans_facility_id"`
		CurrFacilityID  int `json:"curr_facility_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&transRequest); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	log.add("user_id", transRequest.UserID)
	log.add("admin_id", args.UserID)
	log.add("transfer_facility_id", transRequest.TransFacilityID)
	log.add("current_facility_id", transRequest.CurrFacilityID)

	user, err := srv.Db.GetUserByID(uint(transRequest.UserID))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	// An admin's location is changed on the Admins screen, which checks who
	// may change it.
	if user.Role != models.Student {
		return newBadRequestServiceError(errors.New("user is not a resident"), "Only residents can be transferred")
	}
	if user.DeactivatedAt != nil {
		return newBadRequestServiceError(errors.New("cannot transfer deactivated user"), "User is deactivated")
	}
	if err := srv.requireInstitution(uint(transRequest.TransFacilityID)); err != nil {
		return err
	}
	// Programs goes first, and ending the enrollments again changes nothing,
	// so a transfer that fails after this is finished by trying again.
	if err := srv.programs.EndEnrollmentsForTransfer(r.Context(), uint(transRequest.UserID), uint(transRequest.CurrFacilityID)); err != nil {
		return newInternalServerServiceError(err, "error updating program_class_enrollments")
	}
	tx, err := srv.Db.TransferResident(&args, transRequest.UserID, transRequest.TransFacilityID)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	err = srv.updateFacilityInKratosIdentity(transRequest.UserID, transRequest.TransFacilityID)
	if err != nil {
		tx.Rollback()
		return newInternalServerServiceError(err, "error updating facility in kratos")
	}
	log.info("successfully transferred resident")
	transFacilityID := uint(transRequest.TransFacilityID)
	facilityTransfer := models.NewUserAccountHistory(uint(transRequest.UserID), models.FacilityTransfer, &args.UserID, nil, &transFacilityID)
	if err := srv.Db.InsertUserAccountHistoryAction(r.Context(), facilityTransfer); err != nil {
		tx.Rollback()
		return newCreateRequestServiceError(err)
	}
	if err := tx.Commit().Error; err != nil {
		// transfer back to original facility if we cannot commit tx
		err = srv.updateFacilityInKratosIdentity(transRequest.UserID, transRequest.CurrFacilityID)
		// pray that this never happens 🙏
		log.error("Error committing transaction AND updating user facility in kratos: " + err.Error())
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, "successfully transferred resident")
}

func (srv *Server) handleGetUserNotes(w http.ResponseWriter, r *http.Request, log sLog) error {
	id := r.PathValue("id")
	userId, err := strconv.Atoi(id)
	if err != nil {
		return newInvalidIdServiceError(err, "error converting user_id")
	}
	if err := srv.checkViewUserByID(r, uint(userId)); err != nil {
		return err
	}
	notes, err := srv.Db.GetUserNotes(r.Context(), uint(userId))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, notes)
}

func (srv *Server) handleCreateUserNote(w http.ResponseWriter, r *http.Request, log sLog) error {
	id := r.PathValue("id")
	userId, err := strconv.Atoi(id)
	if err != nil {
		return newInvalidIdServiceError(err, "error converting user_id")
	}
	claims := r.Context().Value(ClaimsKey).(*Claims)
	user, err := srv.Db.GetUserByID(uint(userId))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	// A note on a resident is added on their profile; one on an admin
	// changes their account.
	screen, action := permissions.SecurityUsers, permissions.Edit
	if user.Role == models.Student {
		screen, action = permissions.ResidentProfile, permissions.Add
	}
	if !claims.can(screen, action) {
		return newPermissionDeniedError(screen, action)
	}
	if user.Role != models.Student && !claims.canSwitchFacility() {
		return newCentralOfficeOnlyError()
	}
	var body struct {
		Note string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		return newBadRequestServiceError(err, "invalid request body")
	}
	if strings.TrimSpace(body.Note) == "" {
		return newBadRequestServiceError(errors.New("note is required"), "note cannot be empty")
	}
	note := &models.UserNote{
		UserID: uint(userId),
		Note:   strings.TrimSpace(body.Note),
	}
	note.CreateUserID = &claims.UserID
	if err := srv.Db.CreateUserNote(r.Context(), note); err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusCreated, "Note added successfully")
}

func (srv *Server) handleBulkUpload(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)

	err := r.ParseMultipartForm(5 << 20) // 5mb file size limit for reference
	if err != nil {
		log.add("error", "failed to parse multipart form")
		return newBadRequestServiceError(err, "file too large or invalid format")
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		log.errorf("error closing file %v", err)
	}

	defer func() {
		if file.Close() != nil {
			log.errorf("Failed to close file %v", err)
		}
	}()

	if !strings.HasSuffix(strings.ToLower(header.Filename), ".csv") {
		log.add("filename", header.Filename)
		return newBadRequestServiceError(errors.New("invalid file type"), "file type not supported - only .csv files can be uploaded")
	}

	fileBytes, err := io.ReadAll(file)
	if err != nil {
		log.add("error", "failed to read file")
		return newInternalServerServiceError(err, "failed to read file")
	}

	if len(fileBytes) == 0 {
		return newBadRequestServiceError(errors.New("empty file"), "file is empty - no data found")
	}

	log.add("filename", header.Filename)
	log.add("file_size", len(fileBytes))
	log.add("facility_id", claims.FacilityID)

	records, err := src.ParseCSVFile(fileBytes)
	if err != nil {
		log.add("parse_error", err.Error())
		return newBadRequestServiceError(err, err.Error())
	}

	if len(records) == 0 {
		return newBadRequestServiceError(errors.New("empty file"), "file is empty - no data found")
	}

	headers := records[0]
	headerMap, err := src.ValidateCSVHeaders(headers)
	if err != nil {
		log.add("validation_error", err.Error())
		return newBadRequestServiceError(err, err.Error())
	}

	var validRows []models.ValidatedUserRow
	var invalidRows []models.InvalidUserRow
	existingResidentIDs := make(map[string]int)
	existingUsernames := make(map[string]int)

	checkIdentity := func(username string, docID string) (bool, bool) {
		return srv.Db.UserIdentityExists(username, docID)
	}
	normalizeUsername := func(username string) string {
		return stripNonAlphaChars(username, isUsernameChar)
	}

	for i, record := range records[1:] {
		rowNum := i + 2

		validRow, invalidRow := src.ValidateUserRow(record, rowNum, headerMap, existingResidentIDs, checkIdentity, existingUsernames, normalizeUsername)
		if validRow != nil {
			validRows = append(validRows, *validRow)
		}
		if invalidRow != nil {
			invalidRows = append(invalidRows, *invalidRow)
		}
	}

	log.add("valid_count", len(validRows))
	log.add("error_count", len(invalidRows))
	log.info("CSV upload processed and validated")

	var errorCSVData []byte
	if len(invalidRows) > 0 {
		errorCSVData, err = src.GenerateErrorCSV(invalidRows)
		if err != nil {
			log.add("error", err.Error())
			return newInternalServerServiceError(err, "failed to generate error report")
		}
	}

	response := models.BulkUploadResponse{
		ValidCount:   len(validRows),
		ErrorCount:   len(invalidRows),
		ValidRows:    validRows,
		InvalidRows:  invalidRows,
		ErrorCSVData: errorCSVData,
	}

	return writeJsonResponse(w, http.StatusOK, response)
}

func (srv *Server) handleBulkCreate(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)

	var validRows []models.ValidatedUserRow

	if err := json.NewDecoder(r.Body).Decode(&validRows); err != nil {
		log.add("error", "failed to decode request body")
		return newBadRequestServiceError(err, "invalid request body")
	}

	if len(validRows) == 0 {
		return newBadRequestServiceError(errors.New("no valid rows"), "no valid rows provided for user creation")
	}

	facilityID, err := srv.requireFacilityID(r)
	if err != nil {
		return err
	}
	if err := srv.requireInstitution(facilityID); err != nil {
		return err
	}

	log.add("admin_id", claims.UserID)
	log.add("facility_id", facilityID)
	log.add("users_to_create", len(validRows))

	usersToCreate := make([]models.User, 0, len(validRows))
	for _, validRow := range validRows {
		user := models.User{
			Username:   stripNonAlphaChars(validRow.Username, isUsernameChar),
			NameFirst:  validRow.FirstName,
			NameLast:   validRow.LastName,
			DocID:      models.NilIfBlank(validRow.ResidentID),
			Role:       models.Student,
			FacilityID: facilityID,
		}
		usersToCreate = append(usersToCreate, user)
	}

	err = srv.Db.CreateUsersBulk(usersToCreate, claims.UserID)
	if err != nil {
		log.add("transaction_error", err.Error())
		log.error("Bulk user creation transaction failed")
		return newDatabaseServiceError(err)
	}

	log.add("created_users", len(usersToCreate))
	log.info("Bulk user creation transaction completed successfully")

	return writeJsonResponse(w, http.StatusOK, len(usersToCreate))
}

func (srv *Server) handleDeactivateUser(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "user ID")
	}

	claims := r.Context().Value(ClaimsKey).(*Claims)
	user, err := srv.Db.GetUserByID(uint(id))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	if err := checkManageUser(claims, user, permissions.Delete); err != nil {
		return err
	}
	if err := srv.deactivateUser(r.Context(), uint(id), claims.UserID); err != nil {
		return err
	}

	return writeJsonResponse(w, http.StatusOK, "User deactivated successfully")
}

// deactivateUser withdraws the user's program enrollments, then deactivates
// the account. Programs goes first, and withdrawing again changes nothing, so
// a deactivation that fails after that is finished by trying again.
func (srv *Server) deactivateUser(ctx context.Context, userID, adminID uint) error {
	if err := srv.programs.WithdrawEnrollments(ctx, userID); err != nil {
		return newInternalServerServiceError(err, "error updating program_class_enrollments")
	}
	if err := srv.Db.DeactivateUser(ctx, userID, &adminID); err != nil {
		return newDatabaseServiceError(err)
	}
	return nil
}

func (srv *Server) handleGenerateUsageReportPDF(w http.ResponseWriter, r *http.Request, log sLog) error {
	userID, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "error converting user_id")
	}

	subject, err := srv.Db.GetUserByID(uint(userID))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	if err := checkViewUser(r.Context().Value(ClaimsKey).(*Claims), subject); err != nil {
		return err
	}
	subjectFeatures, err := srv.Db.GetFacilityFeatureAccess(subject.FacilityID)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	hasProgramAccess := slices.Contains(subjectFeatures, models.ProgramAccess)

	pdfBytes, err := jasper.GenerateUsageReportPDF(r.Context(), srv.Db, srv.openContent, srv.programs, hasProgramAccess, userID)
	if err != nil {
		log.errorf("jasper service error: %v", err)
		return newInternalServerServiceError(err, "failed to generate PDF report")
	}

	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", "attachment; filename=transcript.pdf")

	_, err = w.Write(pdfBytes)
	return err
}

func (srv *Server) handleBulkResetPassword(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)
	var req struct {
		UserIDs []uint `json:"user_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	if len(req.UserIDs) == 0 {
		return newBadRequestServiceError(errors.New("no user IDs provided"), "user_ids is required")
	}
	var facID uint
	if !claims.canSwitchFacility() {
		facID = claims.FacilityID
	}
	users, err := srv.Db.GetUsersByIDs(r.Context(), req.UserIDs, facID, models.Student, models.FacilityAdmin, models.DepartmentAdmin)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	type successEntry struct {
		UserID       uint    `json:"user_id"`
		Username     string  `json:"username"`
		Name         string  `json:"name"`
		DocID        *string `json:"doc_id"`
		TempPassword string  `json:"temp_password"`
	}
	type failedEntry struct {
		UserID   uint   `json:"user_id"`
		Username string `json:"username"`
		Name     string `json:"name"`
		Reason   string `json:"reason"`
	}
	var successes []successEntry
	var failures []failedEntry
	for i := range users {
		user := &users[i]
		if !claims.canManage(user) || srv.checkResetPassword(claims, user) != nil {
			log.add("user_id", user.ID)
			log.warn("bulk reset: caller can't reset this user's password")
			failures = append(failures, failedEntry{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "not authorized to reset password for this user"})
			continue
		}
		lockedStatus, err := srv.Db.IsAccountLocked(user.ID)
		if err != nil {
			log.add("user_id", user.ID)
			log.error("bulk reset: error checking locked status")
			failures = append(failures, failedEntry{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error checking locked status"})
			continue
		}
		if lockedStatus.IsLocked {
			if err := srv.Db.ResetFailedLoginAttempts(user.ID); err != nil {
				log.add("user_id", user.ID)
				log.error("bulk reset: error resetting failed login attempts")
				failures = append(failures, failedEntry{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error resetting failed login attempts"})
				continue
			}
		}
		newPass, err := user.CreateTempPassword()
		if err != nil {
			log.add("user_id", user.ID)
			log.error("bulk reset: error creating temp password")
			failures = append(failures, failedEntry{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error creating temp password"})
			continue
		}
		if user.KratosID == nil {
			if err := srv.HandleCreateUserKratosRecovering(user.Username, newPass); err != nil {
				log.add("user_id", user.ID)
				log.error("bulk reset: error creating user in kratos")
				failures = append(failures, failedEntry{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error creating identity"})
				continue
			}
		} else {
			kratosC := claimsFromUser(user)
			kratosC.PasswordReset = true
			if err := srv.handleUpdatePasswordKratos(kratosC, newPass, true); err != nil {
				log.add("user_id", user.ID)
				log.error("bulk reset: error updating password in kratos")
				failures = append(failures, failedEntry{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error updating password"})
				continue
			}
		}
		resetPw := models.NewUserAccountHistory(user.ID, models.ResetPassword, &claims.UserID, nil, nil)
		if err := srv.Db.InsertUserAccountHistoryAction(r.Context(), resetPw); err != nil {
			log.add("user_id", user.ID)
			log.error("bulk reset: error inserting account history")
		}
		successes = append(successes, successEntry{
			UserID:       user.ID,
			Username:     user.Username,
			Name:         user.NameFirst + " " + user.NameLast,
			DocID:        user.DocID,
			TempPassword: newPass,
		})
	}
	return writeJsonResponse(w, http.StatusOK, map[string]any{
		"successes": successes,
		"failures":  failures,
	})
}

func (srv *Server) handleBulkDeactivateUsers(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)
	var req struct {
		UserIDs []uint `json:"user_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	if len(req.UserIDs) == 0 {
		return newBadRequestServiceError(errors.New("no user IDs provided"), "user_ids is required")
	}
	var facID uint
	if !claims.canSwitchFacility() {
		facID = claims.FacilityID
	}
	users, err := srv.Db.GetUsersByIDs(r.Context(), req.UserIDs, facID, models.Student)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	type failedEntry struct {
		UserID   uint   `json:"user_id"`
		Username string `json:"username"`
		Name     string `json:"name"`
		Reason   string `json:"reason"`
	}
	var successCount int
	var failures []failedEntry
	for _, user := range users {
		if err := srv.deactivateUser(r.Context(), user.ID, claims.UserID); err != nil {
			log.add("user_id", user.ID)
			log.error("bulk deactivate: error deactivating user")
			failures = append(failures, failedEntry{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error deactivating user"})
			continue
		}
		successCount++
	}
	return writeJsonResponse(w, http.StatusOK, map[string]any{
		"success_count": successCount,
		"failed_count":  len(failures),
		"failures":      failures,
	})
}

type bulkUserFailure struct {
	UserID   uint   `json:"user_id"`
	Username string `json:"username"`
	Name     string `json:"name"`
	Reason   string `json:"reason"`
}

func reportMissingUserIDs(requested []uint, found []models.User) []bulkUserFailure {
	seen := make(map[uint]struct{}, len(found))
	for _, u := range found {
		seen[u.ID] = struct{}{}
	}
	var missing []bulkUserFailure
	for _, id := range requested {
		if _, ok := seen[id]; !ok {
			missing = append(missing, bulkUserFailure{
				UserID: id,
				Reason: "not found or out of scope",
			})
		}
	}
	return missing
}

func (srv *Server) handleBulkDeleteUsers(w http.ResponseWriter, r *http.Request, log sLog) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)
	var req struct {
		UserIDs []uint `json:"user_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	if len(req.UserIDs) == 0 {
		return newBadRequestServiceError(errors.New("no user IDs provided"), "user_ids is required")
	}
	var facID uint
	if !claims.canSwitchFacility() {
		facID = claims.FacilityID
	}
	users, err := srv.Db.GetUsersByIDs(r.Context(), req.UserIDs, facID, models.Student, models.FacilityAdmin, models.DepartmentAdmin)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	var successCount int
	failures := reportMissingUserIDs(req.UserIDs, users)
	for _, user := range users {
		if !claims.canManage(&user) || checkManageUser(claims, &user, permissions.Delete) != nil {
			log.add("user_id", user.ID)
			log.warn("bulk delete: caller can't delete this user")
			failures = append(failures, bulkUserFailure{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "not authorized to delete this user"})
			continue
		}
		if err := srv.deleteIdentityInKratos(r.Context(), user.KratosID); err != nil {
			log.add("user_id", user.ID)
			log.error("bulk delete: error deleting identity in kratos")
			failures = append(failures, bulkUserFailure{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error deleting identity"})
			continue
		}
		if err := srv.WithUserContext(r).DeleteUser(int(user.ID)); err != nil {
			log.add("user_id", user.ID)
			log.error("bulk delete: error deleting user")
			failures = append(failures, bulkUserFailure{UserID: user.ID, Username: user.Username, Name: user.NameFirst + " " + user.NameLast, Reason: "error deleting user"})
			continue
		}
		successCount++
	}
	return writeJsonResponse(w, http.StatusOK, map[string]any{
		"success_count": successCount,
		"failed_count":  len(failures),
		"failures":      failures,
	})
}
