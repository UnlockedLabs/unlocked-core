package database

import (
	"fmt"

	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	log "github.com/sirupsen/logrus"
	"gorm.io/gorm"
)

// GetInstitutions returns the I locations, the facilities that residents,
// programs and classes belong to.
func (db *DB) GetInstitutions(page, itemsPerPage int) (int64, []models.Facility, error) {
	var total int64
	var facilities []models.Facility

	tx := db.Model(&models.Facility{}).Where("location_type = ?", models.Institution)
	if err := tx.Count(&total).Error; err != nil {
		return total, nil, newGetRecordsDBError(err, "facilities")
	}
	if err := tx.Limit(itemsPerPage).Offset(calcOffset(page, itemsPerPage)).Find(&facilities).Error; err != nil {
		return total, nil, newGetRecordsDBError(err, "facilities")
	}
	return total, facilities, nil
}

// GetAllFacilitiesWithStats returns the I locations, or every location when
// allLocations is set.
func (db *DB) GetAllFacilitiesWithStats(args *models.QueryContext, allLocations bool) ([]models.FacilityWithStats, error) {
	types := []models.LocationType{models.Institution}
	if allLocations {
		types = append(types, models.AdminLocation)
	}
	if err := db.Model(&models.Facility{}).Where("location_type IN ?", types).Count(&args.Total).Error; err != nil {
		return nil, newGetRecordsDBError(err, "facilities")
	}

	// The handler adds the Programs and Open Content numbers from their apis.
	const query = `SELECT
			f.id, f.name, f.timezone, f.location_type, f.created_at, f.updated_at,
			COUNT(DISTINCT CASE WHEN u.role = 'student' AND u.deleted_at IS NULL AND u.deactivated_at IS NULL THEN u.id END) AS total_residents,
			NOT (
				EXISTS(SELECT 1 FROM users WHERE facility_id = f.id AND deleted_at IS NULL)
				OR EXISTS(SELECT 1 FROM user_account_history WHERE facility_id = f.id)
			) AS can_delete
		FROM facilities f
		LEFT JOIN users u ON u.facility_id = f.id
		WHERE f.deleted_at IS NULL AND f.location_type IN ?
		GROUP BY f.id, f.name, f.timezone, f.location_type, f.created_at, f.updated_at
		ORDER BY f.name ASC
	`
	var results []models.FacilityWithStats
	if err := db.Raw(query, types).Offset(args.CalcOffset()).Limit(args.PerPage).Scan(&results).Error; err != nil {
		return nil, newGetRecordsDBError(err, "facilities")
	}
	return results, nil
}

// CountAdminLocations is how many A locations aren't deleted.
func (db *DB) CountAdminLocations() (int64, error) {
	var count int64
	if err := db.Model(&models.Facility{}).Where("location_type = ?", models.AdminLocation).Count(&count).Error; err != nil {
		return 0, newGetRecordsDBError(err, "facilities")
	}
	return count, nil
}

// SetFacilityTimezone changes only a facility's timezone.
func (db *DB) SetFacilityTimezone(id uint, timezone string) error {
	if err := db.Model(&models.Facility{}).Where("id = ?", id).Update("timezone", timezone).Error; err != nil {
		return newUpdateDBError(err, "facilities")
	}
	return nil
}

func (db *DB) GetFacilityByID(id int) (*models.Facility, error) {
	var facility models.Facility
	if err := db.Where("id = ?", fmt.Sprintf("%d", id)).First(&facility).Error; err != nil {
		return nil, newNotFoundDBError(err, "facilities")
	}
	return &facility, nil
}

func (db *DB) GetFacilityNamesByIDs(ids []uint) ([]string, error) {
	var names []string
	if len(ids) == 0 {
		return names, nil
	}
	if err := db.Model(&models.Facility{}).Where("id IN ?", ids).Order("name").Pluck("name", &names).Error; err != nil {
		return nil, newGetRecordsDBError(err, "facilities")
	}
	return names, nil
}

func (db *DB) CreateFacility(facility *models.Facility) error {
	if err := Validate().Struct(facility); err != nil {
		log.Error("Validation Error")
		return NewDBError(err, "facilities")
	}

	if err := db.Create(&facility).Error; err != nil {
		log.Error("error creating facility in database")
		return newCreateDBError(err, "facilities")
	}
	return nil
}

func (db *DB) UpdateFacility(facility *models.Facility, id uint) error {
	facility.ID = id
	if err := Validate().Struct(facility); err != nil {
		log.Error("Validation Error")
		return NewDBError(err, "facilities")
	}
	// Updates leaves out empty fields, so a location keeps its type when an
	// update doesn't name one.
	if err := db.Model(facility).Updates(facility).Error; err != nil {
		log.WithField("facility_id", facility.ID).Error("error updating facility name database/UpdateFacility")
		return newUpdateDBError(err, "facilities")
	}
	return nil
}

func (db *DB) DeleteFacility(id int) error {
	updates := db.softDeleteMap()
	result := db.Model(&models.Facility{}).
		Where("id = ? AND deleted_at IS NULL", fmt.Sprintf("%d", id)).
		Updates(updates)
	if result.Error != nil {
		return newDeleteDBError(result.Error, "facilities")
	}
	if result.RowsAffected == 0 {
		return newDeleteDBError(gorm.ErrRecordNotFound, "facilities")
	}
	return nil
}
