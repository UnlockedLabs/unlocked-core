package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/UnlockedLabs/unlocked-core/backend/src/database"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	ocapi "github.com/UnlockedLabs/unlocked-contracts/opencontent"
	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	programsapi "github.com/UnlockedLabs/unlocked-contracts/programs"
)

func (srv *Server) registerFacilitiesRoutes() []routeDef {
	return []routeDef{
		newAdminRoute("GET /api/facilities", srv.handleIndexFacilities),
		newAdminRoute("GET /api/facilities/{id}", srv.handleShowFacility),
		withPermission(newDeptAdminRoute("POST /api/facilities", srv.handleCreateFacility), permissions.Add, permissions.Facilities),
		withPermission(newDeptAdminRoute("GET /api/facilities/{id}/delete-check", srv.handleGetFacilityDeleteCheck), permissions.Delete, permissions.Facilities),
		withPermission(newDeptAdminRoute("DELETE /api/facilities/{id}", srv.handleDeleteFacility), permissions.Delete, permissions.Facilities),
		withPermission(newDeptAdminRoute("PATCH /api/facilities/{id}", srv.handleUpdateFacility), permissions.Edit, permissions.Facilities),
	}
}

/**
* GET: /api/facility/{id}
**/
func (srv *Server) handleIndexFacilities(w http.ResponseWriter, r *http.Request, log sLog) error {
	args := srv.getQueryContext(r)
	allLocations := r.URL.Query().Get("all_locations") == "true"
	facilities, err := srv.Db.GetAllFacilitiesWithStats(&args, allLocations)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	ids := make([]uint, len(facilities))
	for i, f := range facilities {
		ids[i] = f.ID
	}
	progs, err := srv.programs.FacilityPrograms(r.Context(), ids)
	if err != nil {
		return newDatabaseServiceError(database.NewDBError(err, "error getting facilities"))
	}
	content, err := srv.openContent.FacilityContent(r.Context(), ids)
	if err != nil {
		return newDatabaseServiceError(database.NewDBError(err, "error getting facilities"))
	}
	adminLocations, err := srv.Db.CountAdminLocations()
	if err != nil {
		return newDatabaseServiceError(err)
	}
	for i := range facilities {
		if facilities[i].LocationType == models.AdminLocation && adminLocations == 1 {
			facilities[i].OnlyAdminLocation = true
			facilities[i].CanDelete = false
		}
		p := progs[facilities[i].ID]
		facilities[i].ActivePrograms = p.ActivePrograms
		facilities[i].ActiveClasses = p.ActiveClasses
		// The query already counted core's blockers into CanDelete.
		var blockers models.FacilityBlockingChildren
		addModuleBlockers(&blockers, p, content[facilities[i].ID])
		if blockers.HasAny() {
			facilities[i].CanDelete = false
		}
	}
	return writePaginatedResponse(w, http.StatusOK, facilities, args.IntoMeta())
}

/**
* GET: /api/facility/{id}
**/
func (srv *Server) handleShowFacility(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "facility ID")
	}
	log.add("facility_id", id)
	facility, err := srv.Db.GetFacilityByID(id)
	if err != nil {
		return newDatabaseServiceError(err)
	}

	return writeJsonResponse(w, http.StatusOK, facility)
}

func (srv *Server) handleCreateFacility(w http.ResponseWriter, r *http.Request, log sLog) error {
	var facility models.Facility
	err := json.NewDecoder(r.Body).Decode(&facility)
	if err != nil {
		return newJSONReqBodyServiceError(err)
	}
	claims := r.Context().Value(ClaimsKey).(*Claims)
	if facility.LocationType == models.AdminLocation && claims.Role != models.SystemAdmin {
		return newLocationTypeForbiddenError()
	}
	err = srv.WithUserContext(r).CreateFacility(&facility)
	if err != nil {
		log.add("facility_name", facility.Name)
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusCreated, facility)
}

func (srv *Server) handleUpdateFacility(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "facility ID")
	}
	log.add("facility_id", id)
	var facility models.Facility
	err = json.NewDecoder(r.Body).Decode(&facility)
	if err != nil {
		return newJSONReqBodyServiceError(err)
	}
	claims := r.Context().Value(ClaimsKey).(*Claims)
	if facility.LocationType != "" && claims.Role != models.SystemAdmin {
		current, err := srv.Db.GetFacilityByID(id)
		if err != nil {
			return newDatabaseServiceError(err)
		}
		if facility.LocationType != current.LocationType {
			return newLocationTypeForbiddenError()
		}
	}
	if facility.LocationType == models.AdminLocation {
		if err := srv.checkCanBeAdminLocation(r.Context(), uint(id)); err != nil {
			return err
		}
	}
	if facility.LocationType == models.Institution {
		current, err := srv.Db.GetFacilityByID(id)
		if err != nil {
			return newDatabaseServiceError(err)
		}
		last, err := srv.isLastAdminLocation(current)
		if err != nil {
			return err
		}
		if last {
			return newBadRequestServiceError(nil, "The last Admin location can't become an institution")
		}
	}
	err = srv.WithUserContext(r).UpdateFacility(&facility, uint(id))
	if err != nil {
		log.add("facilityName", facility.Name)
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusOK, "facility updated successfully")
}

// newLocationTypeForbiddenError refuses an admin other than a system admin who
// tries to choose a location's type: an A location sees every facility.
func newLocationTypeForbiddenError() error {
	return NewServiceError(errors.New("only system admins set location types"), http.StatusForbidden, "Only system admins can choose a location's type")
}

// isLastAdminLocation is whether f is the only A location left. Admins who see
// every facility need one to belong to.
func (srv *Server) isLastAdminLocation(f *models.Facility) (bool, error) {
	if f.LocationType != models.AdminLocation {
		return false, nil
	}
	count, err := srv.Db.CountAdminLocations()
	if err != nil {
		return false, newDatabaseServiceError(err)
	}
	return count == 1, nil
}

// checkCanBeAdminLocation refuses making a facility an A location while
// residents, programs or classes belong to it: they belong to institutions,
// and every admin at an A location sees every facility.
func (srv *Server) checkCanBeAdminLocation(ctx context.Context, id uint) error {
	stats, err := srv.Db.GetUserStats(ctx, &id)
	if err != nil {
		return newDatabaseServiceError(err)
	}
	progs, err := srv.programs.FacilityPrograms(ctx, []uint{id})
	if err != nil {
		return newDatabaseServiceError(database.NewDBError(err, "error getting facility programs"))
	}
	p := progs[id]
	if stats.Total > 0 || p.Programs > 0 || p.Classes > 0 || p.Rooms > 0 {
		return newBadRequestServiceError(nil, "A location with residents, programs, classes or rooms must be an institution")
	}
	return nil
}

/**
* GET: /api/facilities/{id}/delete-check
* Preflight used by the UI to decide whether the delete control is enabled and,
* when it is not, what is blocking the delete.
 */
func (srv *Server) handleGetFacilityDeleteCheck(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "facility ID")
	}
	log.add("facility_id", id)
	blockers, err := srv.facilityBlockers(r.Context(), id)
	if err != nil {
		return err
	}
	payload := struct {
		CanDelete bool                            `json:"can_delete"`
		Blockers  models.FacilityBlockingChildren `json:"blockers"`
	}{
		CanDelete: !blockers.HasAny(),
		Blockers:  blockers,
	}
	return writeJsonResponse(w, http.StatusOK, payload)
}

/**
* DELETE: /api/facility/{id}
* A facility may only be deleted when it has no associated records. The guard is
* re-checked here (not only in the preflight) so a stale UI cannot force a delete.
 */
func (srv *Server) handleDeleteFacility(w http.ResponseWriter, r *http.Request, log sLog) error {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		return newInvalidIdServiceError(err, "facility ID")
	}
	log.add("facilityId", id)
	blockers, err := srv.facilityBlockers(r.Context(), id)
	if err != nil {
		return err
	}
	if blockers.HasAny() {
		log.info("facility delete blocked by associated records")
		return writeFacilityDeleteConflictResponse(w, "cannot delete: facility has associated records", blockers)
	}
	if err = srv.WithUserContext(r).DeleteFacility(id); err != nil {
		return newDatabaseServiceError(err)
	}
	return writeJsonResponse(w, http.StatusNoContent, "facility deleted successfully")
}

// facilityBlockers counts the rows that point at a facility: core's, and
// Programs' and Open Content's from their apis.
func (srv *Server) facilityBlockers(ctx context.Context, id int) (models.FacilityBlockingChildren, error) {
	blockers, err := srv.Db.FacilityBlockingChildren(id)
	if err != nil {
		return blockers, newDatabaseServiceError(err)
	}
	facility, err := srv.Db.GetFacilityByID(id)
	if err != nil {
		return blockers, newDatabaseServiceError(err)
	}
	if blockers.OnlyAdminLocation, err = srv.isLastAdminLocation(facility); err != nil {
		return blockers, err
	}
	progs, err := srv.programs.FacilityPrograms(ctx, []uint{uint(id)})
	if err != nil {
		return blockers, newDatabaseServiceError(database.NewDBError(err, "error getting delete_guard_facility_counts"))
	}
	content, err := srv.openContent.FacilityContent(ctx, []uint{uint(id)})
	if err != nil {
		return blockers, newDatabaseServiceError(database.NewDBError(err, "error getting delete_guard_facility_counts"))
	}
	addModuleBlockers(&blockers, progs[uint(id)], content[uint(id)])
	return blockers, nil
}

// addModuleBlockers copies Programs' and Open Content's counts for a facility
// onto its blockers.
func addModuleBlockers(b *models.FacilityBlockingChildren, p programsapi.FacilityPrograms, c ocapi.FacilityContent) {
	b.Classes = p.Classes
	b.Programs = p.Programs
	b.Rooms = p.Rooms
	b.OpenContentActivity = c.Activities
	b.OpenContentFavorites = c.Favorites
	b.VisibilityStatuses = c.VisibilityStatuses
}
