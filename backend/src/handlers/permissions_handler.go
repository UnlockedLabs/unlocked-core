package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/UnlockedLabs/unlocked-core/backend/src/database"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"
)

// maxPermissionNameLen matches the name and title columns (VARCHAR(255),
// migration 00081).
const maxPermissionNameLen = 255

// Each route needs its user management screen's permission, and an admin at
// Central Office or a system admin. Permissions never govern system admins, so
// no one can lock every manager out.
func (srv *Server) registerPermissionRoutes() []routeDef {
	routes := []routeDef{
		// Group Permissions lists the screens a group can be given.
		withPermission(newAdminRoute("GET /api/permission-screens", srv.handleIndexPermissionScreens), permissions.View, permissions.SecurityScreens, permissions.SecurityGroupPermissions),
		withPermission(newAdminRoute("GET /api/permission-screens/available", srv.handleIndexAvailableScreens), permissions.View, permissions.SecurityScreens),
		withPermission(newAdminRoute("POST /api/permission-screens", srv.handleCreatePermissionScreen), permissions.Add, permissions.SecurityScreens),
		withPermission(newAdminRoute("PATCH /api/permission-screens/{name}", srv.handleUpdatePermissionScreen), permissions.Edit, permissions.SecurityScreens),
		// The Admins screen lists groups to put admins in.
		withPermission(newAdminRoute("GET /api/permission-groups", srv.handleIndexPermissionGroups), permissions.View, permissions.SecurityGroups, permissions.SecurityGroupPermissions, permissions.SecurityUsers),
		withPermission(newAdminRoute("POST /api/permission-groups", srv.handleCreatePermissionGroup), permissions.Add, permissions.SecurityGroups),
		withPermission(newAdminRoute("GET /api/permission-groups/{id}", srv.handleShowPermissionGroup), permissions.View, permissions.SecurityGroups, permissions.SecurityGroupPermissions),
		withPermission(newAdminRoute("PATCH /api/permission-groups/{id}", srv.handleUpdatePermissionGroup), permissions.Edit, permissions.SecurityGroups),
		withPermission(newAdminRoute("DELETE /api/permission-groups/{id}", srv.handleDeletePermissionGroup), permissions.Delete, permissions.SecurityGroups),
		withPermission(newAdminRoute("GET /api/permission-groups/{id}/screens", srv.handleIndexGroupScreens), permissions.View, permissions.SecurityGroupPermissions),
		withPermission(newAdminRoute("POST /api/permission-groups/{id}/screens", srv.handleAddGroupScreen), permissions.Add, permissions.SecurityGroupPermissions),
		withPermission(newAdminRoute("PATCH /api/permission-groups/{id}/screens", srv.handleUpdateGroupScreens), permissions.Edit, permissions.SecurityGroupPermissions),
		withPermission(newAdminRoute("DELETE /api/permission-groups/{id}/screens/{screen}", srv.handleRemoveGroupScreen), permissions.Delete, permissions.SecurityGroupPermissions),
		withPermission(validatedAdminRoute("GET /api/users/{id}/permission-groups", srv.handleIndexUserPermissionGroups, ManagedUserResolver("id")), permissions.View, permissions.SecurityUsers),
		validatedAdminRoute("PUT /api/users/{id}/permission-groups", srv.handleSetUserPermissionGroups, ManagedUserResolver("id")),
	}
	for i := range routes {
		routes[i] = centralOfficeOnly(routes[i])
	}
	return routes
}

// permissionScreenRequest leaves the switch as it is when Enforced is left
// out, so editing the name can't undo another admin switching it.
type permissionScreenRequest struct {
	Title       string  `json:"title"`
	Description *string `json:"description"`
	Enforced    *bool   `json:"enforced"`
}

// newPermissionScreenRequest has no enforced switch: a screen starts off.
type newPermissionScreenRequest struct {
	Name        permissions.Screen `json:"name"`
	Title       string             `json:"title"`
	Description *string            `json:"description"`
}

type permissionGroupRequest struct {
	Name        string  `json:"name"`
	Description *string `json:"description"`
}

type groupScreenRequest struct {
	ScreenName permissions.Screen `json:"screen_name"`
	CanAdd     bool               `json:"can_add"`
	CanEdit    bool               `json:"can_edit"`
	CanDelete  bool               `json:"can_delete"`
}

func (req groupScreenRequest) grant() permissions.Grant {
	return permissions.Grant{Add: req.CanAdd, Edit: req.CanEdit, Delete: req.CanDelete}
}

type userPermissionGroupsRequest struct {
	GroupIDs []uint `json:"group_ids"`
}

/**
* GET: /api/permission-screens
* Every screen an admin can grant access to, and whether its permissions are
* switched on.
**/
func (srv *Server) handleIndexPermissionScreens(w http.ResponseWriter, r *http.Request, log sLog) error {
	screens, err := srv.Db.PermissionScreens()
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, screens)
}

/**
* GET: /api/permission-screens/available
* The screens the code knows that haven't been added, which are the only ones
* that can be.
**/
func (srv *Server) handleIndexAvailableScreens(w http.ResponseWriter, r *http.Request, log sLog) error {
	screens, err := srv.Db.PermissionScreens()
	if err != nil {
		return newDatabaseServiceError(err)
	}
	available := []permissions.Screen{}
	for _, name := range permissions.All {
		if !slices.ContainsFunc(screens, func(s models.PermissionScreen) bool { return s.Name == name }) {
			available = append(available, name)
		}
	}
	return writeJsonResponse(w, http.StatusOK, available)
}

/**
* POST: /api/permission-screens
* Adds a screen the code knows. A made-up one would look like it protects
* something, but nothing would check it.
**/
func (srv *Server) handleCreatePermissionScreen(w http.ResponseWriter, r *http.Request, log sLog) error {
	var req newPermissionScreenRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	log.add("screen", req.Name)
	if !slices.Contains(permissions.All, req.Name) {
		return newBadRequestServiceError(fmt.Errorf("unknown screen %q", req.Name), "Choose a screen from the list")
	}
	title, err := requiredName(req.Title, "title")
	if err != nil {
		return err
	}
	screen, err := srv.Db.CreatePermissionScreen(adminID(r), req.Name, title, optionalText(req.Description))
	if err != nil {
		return permissionServiceError(err)
	}
	return writeJsonResponse(w, http.StatusCreated, screen)
}

/**
* PATCH: /api/permission-screens/{name}
* Sets a screen's title, description and enforced switch. Switching it on
* starts checking every admin's permissions on that screen.
**/
func (srv *Server) handleUpdatePermissionScreen(w http.ResponseWriter, r *http.Request, log sLog) error {
	name := permissions.Screen(r.PathValue("name"))
	log.add("screen", name)
	var req permissionScreenRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	title, err := requiredName(req.Title, "title")
	if err != nil {
		return err
	}
	log.add("enforced", req.Enforced)
	if req.Enforced != nil && r.Context().Value(ClaimsKey).(*Claims).Role != models.SystemAdmin {
		screens, err := srv.Db.PermissionScreens()
		if err != nil {
			return newDatabaseServiceError(err)
		}
		// Switching a screen off opens it to every admin, whatever their groups.
		if slices.ContainsFunc(screens, func(s models.PermissionScreen) bool { return s.Name == name && s.Enforced != *req.Enforced }) {
			return NewServiceError(errors.New("enforced switch"), http.StatusForbidden, "Only system admins can switch a screen's permissions on or off")
		}
	}
	screen, err := srv.Db.UpdatePermissionScreen(adminID(r), name, title, optionalText(req.Description), req.Enforced)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, screen)
}

/**
* GET: /api/permission-groups?search=
* Every group whose name contains search, with how many screens and members
* each has.
**/
func (srv *Server) handleIndexPermissionGroups(w http.ResponseWriter, r *http.Request, log sLog) error {
	groups, err := srv.Db.PermissionGroups(r.URL.Query().Get("search"))
	if err != nil {
		return newDatabaseServiceError(err)
	}
	ids := make([]uint, len(groups))
	for i, g := range groups {
		ids[i] = g.ID
	}
	givable, err := srv.givableGroups(r.Context().Value(ClaimsKey).(*Claims), ids)
	if err != nil {
		return err
	}
	for i := range groups {
		groups[i].CanGive = givable[groups[i].ID]
	}
	return writeJsonResponse(w, http.StatusOK, groups)
}

/**
* POST: /api/permission-groups
* Adds a group with no screens or members.
**/
func (srv *Server) handleCreatePermissionGroup(w http.ResponseWriter, r *http.Request, log sLog) error {
	var req permissionGroupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	name, err := requiredName(req.Name, "name")
	if err != nil {
		return err
	}
	group, err := srv.Db.CreatePermissionGroup(adminID(r), name, optionalText(req.Description))
	if err != nil {
		return permissionServiceError(err)
	}
	log.add("group_id", group.ID)
	return writeJsonResponse(w, http.StatusCreated, group)
}

/**
* GET: /api/permission-groups/{id}
**/
func (srv *Server) handleShowPermissionGroup(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "group id")
	if err != nil {
		return err
	}
	log.add("group_id", id)
	group, err := srv.Db.PermissionGroup(id)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, group)
}

/**
* PATCH: /api/permission-groups/{id}
* Renames a group and sets its description.
**/
func (srv *Server) handleUpdatePermissionGroup(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "group id")
	if err != nil {
		return err
	}
	log.add("group_id", id)
	var req permissionGroupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	name, err := requiredName(req.Name, "name")
	if err != nil {
		return err
	}
	group, err := srv.Db.UpdatePermissionGroup(adminID(r), id, name, optionalText(req.Description))
	if err != nil {
		return permissionServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, group)
}

/**
* DELETE: /api/permission-groups/{id}
* Deletes a group. A group that still has screens or members can't be deleted.
**/
func (srv *Server) handleDeletePermissionGroup(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "group id")
	if err != nil {
		return err
	}
	log.add("group_id", id)
	if err := srv.Db.DeletePermissionGroup(adminID(r), id); err != nil {
		return permissionServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, "group deleted")
}

/**
* GET: /api/permission-groups/{id}/screens
* Every screen in the group and what the group may do on it.
**/
func (srv *Server) handleIndexGroupScreens(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "group id")
	if err != nil {
		return err
	}
	log.add("group_id", id)
	if _, err := srv.Db.PermissionGroup(id); err != nil {
		return newDatabaseServiceError(err)
	}
	rows, err := srv.Db.GroupScreens(id)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, rows)
}

/**
* POST: /api/permission-groups/{id}/screens
* Gives the group a screen it doesn't have yet.
**/
func (srv *Server) handleAddGroupScreen(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "group id")
	if err != nil {
		return err
	}
	log.add("group_id", id)
	var req groupScreenRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	log.add("screen", req.ScreenName)
	if err := requireHeld(r, map[permissions.Screen]permissions.Grant{req.ScreenName: req.grant()}); err != nil {
		return err
	}
	if err := srv.Db.AddGroupScreen(adminID(r), id, req.ScreenName, req.grant()); err != nil {
		return permissionServiceError(err)
	}
	return writeJsonResponse(w, http.StatusCreated, "screen added to group")
}

/**
* PATCH: /api/permission-groups/{id}/screens
* Sets what the group may do on screens it already has, all at once.
**/
func (srv *Server) handleUpdateGroupScreens(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "group id")
	if err != nil {
		return err
	}
	log.add("group_id", id)
	var req []groupScreenRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	grants := make(map[permissions.Screen]permissions.Grant, len(req))
	for _, row := range req {
		if _, dup := grants[row.ScreenName]; dup {
			return newBadRequestServiceError(fmt.Errorf("screen %q listed twice", row.ScreenName), "each screen can be listed only once")
		}
		grants[row.ScreenName] = row.grant()
	}
	if err := srv.requireHeldBefore(r, id, slices.Collect(maps.Keys(grants))...); err != nil {
		return err
	}
	if err := requireHeld(r, grants); err != nil {
		return err
	}
	if err := srv.Db.UpdateGroupScreens(adminID(r), id, grants); err != nil {
		return permissionServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, "screen permissions updated")
}

/**
* DELETE: /api/permission-groups/{id}/screens/{screen}
* Takes a screen away from the group.
**/
func (srv *Server) handleRemoveGroupScreen(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "group id")
	if err != nil {
		return err
	}
	screen := permissions.Screen(r.PathValue("screen"))
	log.add("group_id", id)
	log.add("screen", screen)
	if err := srv.requireHeldBefore(r, id, screen); err != nil {
		return err
	}
	if err := srv.Db.RemoveGroupScreen(adminID(r), id, screen); err != nil {
		return permissionServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, "screen removed from group")
}

/**
* GET: /api/users/{id}/permission-groups
* Every group and whether the user is in it.
**/
func (srv *Server) handleIndexUserPermissionGroups(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "user id")
	if err != nil {
		return err
	}
	log.add("user_id", id)
	if _, err := srv.Db.GetUserByID(id); err != nil {
		return newDatabaseServiceError(err)
	}
	groups, err := srv.Db.UserPermissionGroups(id)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	ids := make([]uint, len(groups))
	for i, g := range groups {
		ids[i] = g.ID
	}
	givable, err := srv.givableGroups(r.Context().Value(ClaimsKey).(*Claims), ids)
	if err != nil {
		return err
	}
	for i := range groups {
		groups[i].CanGive = givable[groups[i].ID]
	}
	return writeJsonResponse(w, http.StatusOK, groups)
}

/**
* PUT: /api/users/{id}/permission-groups
* Makes a facility or department admin a member of exactly these groups. No
* one can change their own groups.
**/
func (srv *Server) handleSetUserPermissionGroups(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := pathID(r, "id", "user id")
	if err != nil {
		return err
	}
	log.add("user_id", id)
	if id == adminID(r) {
		return NewServiceError(errors.New("own permission groups"), http.StatusForbidden, "You can't change your own groups")
	}
	var req userPermissionGroupsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return newJSONReqBodyServiceError(err)
	}
	user, err := srv.Db.GetUserByID(id)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	if !slices.Contains([]models.UserRole{models.FacilityAdmin, models.DepartmentAdmin}, user.Role) {
		return newBadRequestServiceError(fmt.Errorf("role %q", user.Role), "Only facility and department admins can be in groups")
	}
	claims := r.Context().Value(ClaimsKey).(*Claims)
	if err := checkManageUser(claims, user, permissions.Edit); err != nil {
		return err
	}
	slices.Sort(req.GroupIDs)
	groupIDs := slices.Compact(req.GroupIDs)
	log.add("group_ids", groupIDs)
	if len(groupIDs) == 0 {
		return newBadRequestServiceError(errors.New("no groups"), "Choose at least one group")
	}
	current, err := srv.Db.UserPermissionGroups(id)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	// Taking a group away counts as giving it: both need its access.
	var changed []uint
	for _, g := range current {
		if g.Member != slices.Contains(groupIDs, g.ID) {
			changed = append(changed, g.ID)
		}
	}
	for _, gid := range groupIDs {
		if !slices.ContainsFunc(current, func(g models.UserPermissionGroup) bool { return g.ID == gid }) {
			changed = append(changed, gid)
		}
	}
	if err := srv.checkCanGiveGroups(claims, changed); err != nil {
		return err
	}
	if err := srv.Db.SetUserPermissionGroups(adminID(r), id, groupIDs); err != nil {
		return permissionServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, "groups updated")
}

// permissionServiceError answers the database's permission errors with what
// went wrong, and any other error as newDatabaseServiceError does.
func permissionServiceError(err error) error {
	switch {
	case errors.Is(err, database.ErrPermissionScreenExists):
		return NewServiceError(err, http.StatusConflict, "This screen has already been added")
	case errors.Is(err, database.ErrPermissionGroupNameTaken):
		return NewServiceError(err, http.StatusConflict, "A group with this name already exists")
	case errors.Is(err, database.ErrPermissionGroupInUse):
		return NewServiceError(err, http.StatusConflict, "Remove this group's screens and members before deleting it")
	case errors.Is(err, database.ErrGroupScreenExists):
		return NewServiceError(err, http.StatusConflict, "This screen is already in the group")
	case errors.Is(err, database.ErrGroupScreenMissing):
		return newBadRequestServiceError(err, "This screen isn't in the group")
	case errors.Is(err, database.ErrUnknownPermissionGroup):
		return newBadRequestServiceError(err, "Unknown group")
	default:
		return newDatabaseServiceError(err)
	}
}

// requireHeld refuses grants beyond the caller's own, so no one can give more
// access than they have.
func requireHeld(r *http.Request, grants map[permissions.Screen]permissions.Grant) error {
	claims := r.Context().Value(ClaimsKey).(*Claims)
	if claims.Role == models.SystemAdmin || models.HoldsAll(claims.Permissions, grants) {
		return nil
	}
	return NewServiceError(errors.New("grants more than the admin holds"), http.StatusForbidden, "You can only give access you have yourself")
}

// requireHeldBefore refuses changing a group's screens unless the caller holds
// what the group has on them now, so no one can change access they don't have.
func (srv *Server) requireHeldBefore(r *http.Request, groupID uint, screens ...permissions.Screen) error {
	rows, err := srv.Db.GroupsScreens([]uint{groupID})
	if err != nil {
		return permissionServiceError(err)
	}
	current := models.EffectivePermissions(rows)
	before := make(map[permissions.Screen]permissions.Grant, len(screens))
	for _, s := range screens {
		if g, ok := current[s]; ok {
			before[s] = g
		}
	}
	return requireHeld(r, before)
}

// adminID is the logged-in admin's user id.
func adminID(r *http.Request) uint {
	return r.Context().Value(ClaimsKey).(*Claims).UserID
}

func pathID(r *http.Request, param, what string) (uint, error) {
	id, err := strconv.ParseUint(r.PathValue(param), 10, 32)
	if err != nil || id == 0 {
		return 0, newInvalidIdServiceError(err, what)
	}
	return uint(id), nil
}

// requiredName is s trimmed, or a 400 when that's empty or too long.
func requiredName(s, field string) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", newBadRequestServiceError(fmt.Errorf("%s is empty", field), fmt.Sprintf("%s is required", field))
	}
	if utf8.RuneCountInString(s) > maxPermissionNameLen {
		return "", newBadRequestServiceError(fmt.Errorf("%s too long", field), fmt.Sprintf("%s must be %d characters or fewer", field, maxPermissionNameLen))
	}
	return s, nil
}

// optionalText is s trimmed, and nil when that's empty.
func optionalText(s *string) *string {
	if s == nil {
		return nil
	}
	t := strings.TrimSpace(*s)
	if t == "" {
		return nil
	}
	return &t
}
