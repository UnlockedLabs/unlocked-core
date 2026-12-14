package database

import (
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"

	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	"github.com/sirupsen/logrus"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Errors the permission handlers turn into their own answers.
var (
	ErrPermissionScreenExists   = errors.New("permission screen already added")
	ErrPermissionGroupNameTaken = errors.New("permission group name taken")
	ErrPermissionGroupInUse     = errors.New("permission group has screens or members")
	ErrGroupScreenExists        = errors.New("screen already in group")
	ErrGroupScreenMissing       = errors.New("screen not in group")
	ErrUnknownPermissionGroup   = errors.New("unknown permission group")
)

// PermissionScreens is every screen, by title.
func (db *DB) PermissionScreens() ([]models.PermissionScreen, error) {
	var screens []models.PermissionScreen
	if err := db.Order("title").Find(&screens).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_screens")
	}
	return screens, nil
}

// EnforcedScreens names the screens whose permissions are switched on.
func (db *DB) EnforcedScreens() ([]permissions.Screen, error) {
	names := []permissions.Screen{}
	if err := db.Model(&models.PermissionScreen{}).Where("enforced = ?", true).Order("name").Pluck("name", &names).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_screens")
	}
	return names, nil
}

// UserGroupScreens is every screen row of every group the user is in.
func (db *DB) UserGroupScreens(userID uint) ([]models.PermissionGroupScreen, error) {
	var rows []models.PermissionGroupScreen
	if err := db.Model(&models.PermissionGroupScreen{}).
		Joins("JOIN permission_group_users gu ON gu.group_id = permission_group_screens.group_id").
		Where("gu.user_id = ?", userID).
		Find(&rows).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_group_screens")
	}
	return rows, nil
}

// UsersGroupScreens is every screen row of every group each of these users is
// in, by user id.
func (db *DB) UsersGroupScreens(userIDs []uint) (map[uint][]models.PermissionGroupScreen, error) {
	var rows []struct {
		models.PermissionGroupScreen
		UserID uint
	}
	if err := db.Model(&models.PermissionGroupScreen{}).
		Select("permission_group_screens.*, gu.user_id").
		Joins("JOIN permission_group_users gu ON gu.group_id = permission_group_screens.group_id").
		Where("gu.user_id IN ?", userIDs).
		Scan(&rows).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_group_screens")
	}
	byUser := make(map[uint][]models.PermissionGroupScreen, len(userIDs))
	for _, row := range rows {
		byUser[row.UserID] = append(byUser[row.UserID], row.PermissionGroupScreen)
	}
	return byUser, nil
}

// UsersGroupNames is the groups each of these users is in, by user id, in
// name order.
func (db *DB) UsersGroupNames(userIDs []uint) (map[uint][]models.GroupName, error) {
	var rows []struct {
		models.GroupName
		UserID uint
	}
	if err := db.Model(&models.PermissionGroup{}).
		Select("permission_groups.id, permission_groups.name, gu.user_id").
		Joins("JOIN permission_group_users gu ON gu.group_id = permission_groups.id").
		Where("gu.user_id IN ?", userIDs).
		Order("permission_groups.name").
		Scan(&rows).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_groups")
	}
	byUser := make(map[uint][]models.GroupName, len(userIDs))
	for _, row := range rows {
		byUser[row.UserID] = append(byUser[row.UserID], row.GroupName)
	}
	return byUser, nil
}

// GroupsScreens returns the screens of these groups, or
// ErrUnknownPermissionGroup when one of them doesn't exist.
func (db *DB) GroupsScreens(groupIDs []uint) ([]models.PermissionGroupScreen, error) {
	groupIDs = slices.Compact(slices.Sorted(slices.Values(groupIDs)))
	var found int64
	if err := db.Model(&models.PermissionGroup{}).Where("id IN ?", groupIDs).Count(&found).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_groups")
	}
	if found != int64(len(groupIDs)) {
		return nil, ErrUnknownPermissionGroup
	}
	var rows []models.PermissionGroupScreen
	if err := db.Where("group_id IN ?", groupIDs).Find(&rows).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_group_screens")
	}
	return rows, nil
}

// CreatePermissionScreen adds a screen, switched off and in no group.
func (db *DB) CreatePermissionScreen(adminID uint, name permissions.Screen, title string, description *string) (*models.PermissionScreen, error) {
	screen := models.PermissionScreen{Name: name, Title: title, Description: description, UpdateUserID: &adminID}
	err := db.Transaction(func(tx *gorm.DB) error {
		// Two admins may add it at once, so the insert itself checks.
		res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&screen)
		if res.Error != nil {
			return newCreateDBError(res.Error, "permission_screens")
		}
		if res.RowsAffected == 0 {
			return ErrPermissionScreenExists
		}
		return logPermissionChange(tx, models.PermissionChangeLog{
			AdminID: &adminID, Action: models.ScreenCreated, ScreenName: &name,
		}, nil, screenLogValue(screen))
	})
	if err != nil {
		return nil, err
	}
	return &screen, nil
}

// UpdatePermissionScreen saves a screen's title and description, and its
// enforced switch when one is given. Saving it unchanged does nothing.
func (db *DB) UpdatePermissionScreen(adminID uint, name permissions.Screen, title string, description *string, enforced *bool) (*models.PermissionScreen, error) {
	var screen models.PermissionScreen
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&screen, "name = ?", name).Error; err != nil {
			return newNotFoundDBError(err, "permission_screens")
		}
		old := screenLogValue(screen)
		screen.Title, screen.Description = title, description
		if enforced != nil {
			screen.Enforced = *enforced
		}
		if reflect.DeepEqual(old, screenLogValue(screen)) {
			return nil
		}
		screen.UpdateUserID = &adminID
		if err := tx.Save(&screen).Error; err != nil {
			return newUpdateDBError(err, "permission_screens")
		}
		return logPermissionChange(tx, models.PermissionChangeLog{
			AdminID: &adminID, Action: models.ScreenUpdated, ScreenName: &name,
		}, old, screenLogValue(screen))
	})
	if err != nil {
		return nil, err
	}
	return &screen, nil
}

// PermissionGroups is every group whose name contains search, by name, with
// how many screens and active members each has.
func (db *DB) PermissionGroups(search string) ([]models.PermissionGroupSummary, error) {
	groups := []models.PermissionGroupSummary{}
	query := db.Table("permission_groups g").
		Select(`g.*,
			(SELECT COUNT(*) FROM permission_group_screens gs WHERE gs.group_id = g.id) AS screen_count,
			(SELECT COUNT(*) FROM permission_group_users gu JOIN users u ON u.id = gu.user_id
				WHERE gu.group_id = g.id AND u.deleted_at IS NULL) AS member_count`).
		Order("LOWER(g.name)")
	if search = strings.TrimSpace(search); search != "" {
		query = query.Where("LOWER(g.name) LIKE ?", "%"+strings.ToLower(search)+"%")
	}
	if err := query.Scan(&groups).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_groups")
	}
	return groups, nil
}

// PermissionGroup is one group.
func (db *DB) PermissionGroup(id uint) (*models.PermissionGroup, error) {
	var group models.PermissionGroup
	if err := db.First(&group, id).Error; err != nil {
		return nil, newNotFoundDBError(err, "permission_groups")
	}
	return &group, nil
}

// CreatePermissionGroup adds a group with no screens or members. Names are
// unique whatever their case.
func (db *DB) CreatePermissionGroup(adminID uint, name string, description *string) (*models.PermissionGroup, error) {
	group := models.PermissionGroup{Name: name, Description: description, CreateUserID: &adminID, UpdateUserID: &adminID}
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := checkGroupNameFree(tx, name, 0); err != nil {
			return err
		}
		if err := tx.Create(&group).Error; err != nil {
			return newCreateDBError(err, "permission_groups")
		}
		return logPermissionChange(tx, models.PermissionChangeLog{
			AdminID: &adminID, Action: models.GroupCreated, GroupID: &group.ID,
		}, nil, groupLogValue(group))
	})
	if err != nil {
		return nil, err
	}
	return &group, nil
}

// UpdatePermissionGroup renames a group and sets its description. Saving it
// unchanged does nothing.
func (db *DB) UpdatePermissionGroup(adminID, id uint, name string, description *string) (*models.PermissionGroup, error) {
	var group models.PermissionGroup
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&group, id).Error; err != nil {
			return newNotFoundDBError(err, "permission_groups")
		}
		if err := checkGroupNameFree(tx, name, id); err != nil {
			return err
		}
		old := groupLogValue(group)
		group.Name, group.Description = name, description
		if reflect.DeepEqual(old, groupLogValue(group)) {
			return nil
		}
		group.UpdateUserID = &adminID
		if err := tx.Save(&group).Error; err != nil {
			return newUpdateDBError(err, "permission_groups")
		}
		return logPermissionChange(tx, models.PermissionChangeLog{
			AdminID: &adminID, Action: models.GroupUpdated, GroupID: &group.ID,
		}, old, groupLogValue(group))
	})
	if err != nil {
		return nil, err
	}
	return &group, nil
}

// DeletePermissionGroup deletes a group that has no screens and no active
// members. Memberships left by deleted users go with it.
func (db *DB) DeletePermissionGroup(adminID, id uint) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var group models.PermissionGroup
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&group, id).Error; err != nil {
			return newNotFoundDBError(err, "permission_groups")
		}
		var screens, members int64
		if err := tx.Model(&models.PermissionGroupScreen{}).Where("group_id = ?", id).Count(&screens).Error; err != nil {
			return newGetRecordsDBError(err, "permission_group_screens")
		}
		if err := tx.Model(&models.PermissionGroupUser{}).
			Joins("JOIN users u ON u.id = permission_group_users.user_id").
			Where("permission_group_users.group_id = ? AND u.deleted_at IS NULL", id).
			Count(&members).Error; err != nil {
			return newGetRecordsDBError(err, "permission_group_users")
		}
		if screens > 0 || members > 0 {
			return ErrPermissionGroupInUse
		}
		if err := tx.Where("group_id = ?", id).Delete(&models.PermissionGroupUser{}).Error; err != nil {
			return newDeleteDBError(err, "permission_group_users")
		}
		if err := tx.Delete(&group).Error; err != nil {
			return newDeleteDBError(err, "permission_groups")
		}
		return logPermissionChange(tx, models.PermissionChangeLog{
			AdminID: &adminID, Action: models.GroupDeleted, GroupID: &id,
		}, groupLogValue(group), nil)
	})
}

// GroupScreens is every screen in a group with what the group may do on it,
// by title.
func (db *DB) GroupScreens(groupID uint) ([]models.GroupScreenRow, error) {
	rows := []models.GroupScreenRow{}
	if err := db.Table("permission_group_screens gs").
		Select("gs.screen_name, s.title, s.description, gs.can_add, gs.can_edit, gs.can_delete").
		Joins("JOIN permission_screens s ON s.name = gs.screen_name").
		Where("gs.group_id = ?", groupID).
		Order("s.title").
		Scan(&rows).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_group_screens")
	}
	return rows, nil
}

// AddGroupScreen gives a group a screen it doesn't have yet.
func (db *DB) AddGroupScreen(adminID, groupID uint, screen permissions.Screen, grant permissions.Grant) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := lockGroup(tx, groupID); err != nil {
			return err
		}
		var exists int64
		if err := tx.Model(&models.PermissionScreen{}).Where("name = ?", screen).Count(&exists).Error; err != nil {
			return newGetRecordsDBError(err, "permission_screens")
		}
		if exists == 0 {
			return newNotFoundDBError(gorm.ErrRecordNotFound, "permission_screens")
		}
		if err := tx.Model(&models.PermissionGroupScreen{}).Where("group_id = ? AND screen_name = ?", groupID, screen).Count(&exists).Error; err != nil {
			return newGetRecordsDBError(err, "permission_group_screens")
		}
		if exists > 0 {
			return ErrGroupScreenExists
		}
		row := models.PermissionGroupScreen{
			GroupID: groupID, ScreenName: screen,
			CanAdd: grant.Add, CanEdit: grant.Edit, CanDelete: grant.Delete,
			CreateUserID: &adminID, UpdateUserID: &adminID,
		}
		if err := tx.Create(&row).Error; err != nil {
			return newCreateDBError(err, "permission_group_screens")
		}
		return logPermissionChange(tx, models.PermissionChangeLog{
			AdminID: &adminID, Action: models.GroupScreenAdded, GroupID: &groupID, ScreenName: &screen,
		}, nil, grant)
	})
}

// UpdateGroupScreens sets what a group may do on screens it already has, all
// at once. Rows that don't change aren't touched or logged.
func (db *DB) UpdateGroupScreens(adminID, groupID uint, grants map[permissions.Screen]permissions.Grant) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := lockGroup(tx, groupID); err != nil {
			return err
		}
		var rows []models.PermissionGroupScreen
		if err := tx.Where("group_id = ?", groupID).Find(&rows).Error; err != nil {
			return newGetRecordsDBError(err, "permission_group_screens")
		}
		current := make(map[permissions.Screen]models.PermissionGroupScreen, len(rows))
		for _, row := range rows {
			current[row.ScreenName] = row
		}
		for screen := range grants {
			if _, ok := current[screen]; !ok {
				return ErrGroupScreenMissing
			}
		}
		for _, screen := range sortedScreens(grants) {
			row, grant := current[screen], grants[screen]
			old := row.Grant()
			if old == grant {
				continue
			}
			if err := tx.Model(&models.PermissionGroupScreen{}).Where("group_id = ? AND screen_name = ?", groupID, screen).Updates(map[string]any{
				"can_add": grant.Add, "can_edit": grant.Edit, "can_delete": grant.Delete,
				"update_user_id": adminID,
			}).Error; err != nil {
				return newUpdateDBError(err, "permission_group_screens")
			}
			if err := logPermissionChange(tx, models.PermissionChangeLog{
				AdminID: &adminID, Action: models.GroupScreenUpdated, GroupID: &groupID, ScreenName: &screen,
			}, old, grant); err != nil {
				return err
			}
		}
		return nil
	})
}

// RemoveGroupScreen takes a screen away from a group.
func (db *DB) RemoveGroupScreen(adminID, groupID uint, screen permissions.Screen) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := lockGroup(tx, groupID); err != nil {
			return err
		}
		var row models.PermissionGroupScreen
		if err := tx.Where("group_id = ? AND screen_name = ?", groupID, screen).First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrGroupScreenMissing
			}
			return newGetRecordsDBError(err, "permission_group_screens")
		}
		if err := tx.Where("group_id = ? AND screen_name = ?", groupID, screen).Delete(&models.PermissionGroupScreen{}).Error; err != nil {
			return newDeleteDBError(err, "permission_group_screens")
		}
		return logPermissionChange(tx, models.PermissionChangeLog{
			AdminID: &adminID, Action: models.GroupScreenRemoved, GroupID: &groupID, ScreenName: &screen,
		}, row.Grant(), nil)
	})
}

// UserPermissionGroups is every group, by name, and whether the user is in it.
func (db *DB) UserPermissionGroups(userID uint) ([]models.UserPermissionGroup, error) {
	groups := []models.UserPermissionGroup{}
	if err := db.Table("permission_groups g").
		Select("g.id, g.name, g.description, gu.user_id IS NOT NULL AS member").
		Joins("LEFT JOIN permission_group_users gu ON gu.group_id = g.id AND gu.user_id = ?", userID).
		Order("LOWER(g.name)").
		Scan(&groups).Error; err != nil {
		return nil, newGetRecordsDBError(err, "permission_groups")
	}
	return groups, nil
}

// SetUserPermissionGroups makes the user a member of exactly groupIDs, adding
// and removing only what changed.
func (db *DB) SetUserPermissionGroups(adminID, userID uint, groupIDs []uint) error {
	return db.Transaction(func(tx *gorm.DB) error {
		// Two admins may save this user's groups at once. Each would add only
		// its own groups to what it read, leaving the user in both sets, so
		// the second waits here and then reads what the first saved.
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&models.User{}, userID).Error; err != nil {
			return newNotFoundDBError(err, "users")
		}
		var current []uint
		if err := tx.Model(&models.PermissionGroupUser{}).Where("user_id = ?", userID).Pluck("group_id", &current).Error; err != nil {
			return newGetRecordsDBError(err, "permission_group_users")
		}
		var groups []models.PermissionGroup
		if err := tx.Where("id IN ?", append(slices.Clone(groupIDs), current...)).Find(&groups).Error; err != nil {
			return newGetRecordsDBError(err, "permission_groups")
		}
		names := make(map[uint]string, len(groups))
		for _, g := range groups {
			names[g.ID] = g.Name
		}
		for _, id := range groupIDs {
			if _, ok := names[id]; !ok {
				return ErrUnknownPermissionGroup
			}
		}
		for _, id := range groupIDs {
			if slices.Contains(current, id) {
				continue
			}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&models.PermissionGroupUser{
				GroupID: id, UserID: userID, CreateUserID: &adminID,
			}).Error; err != nil {
				return newCreateDBError(err, "permission_group_users")
			}
			if err := logPermissionChange(tx, models.PermissionChangeLog{
				AdminID: &adminID, Action: models.GroupUserAdded, GroupID: &id, UserID: &userID,
			}, nil, map[string]string{"group": names[id]}); err != nil {
				return err
			}
		}
		for _, id := range current {
			if slices.Contains(groupIDs, id) {
				continue
			}
			if err := tx.Where("group_id = ? AND user_id = ?", id, userID).Delete(&models.PermissionGroupUser{}).Error; err != nil {
				return newDeleteDBError(err, "permission_group_users")
			}
			if err := logPermissionChange(tx, models.PermissionChangeLog{
				AdminID: &adminID, Action: models.GroupUserRemoved, GroupID: &id, UserID: &userID,
			}, map[string]string{"group": names[id]}, nil); err != nil {
				return err
			}
		}
		return nil
	})
}

// lockGroup locks a group's row for the rest of the transaction, so changes to
// one group's screens run one at a time.
func lockGroup(tx *gorm.DB, groupID uint) error {
	var group models.PermissionGroup
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&group, groupID).Error; err != nil {
		return newNotFoundDBError(err, "permission_groups")
	}
	return nil
}

func checkGroupNameFree(tx *gorm.DB, name string, exceptID uint) error {
	var taken int64
	if err := tx.Model(&models.PermissionGroup{}).
		Where("LOWER(name) = ? AND id <> ?", strings.ToLower(name), exceptID).
		Count(&taken).Error; err != nil {
		return newGetRecordsDBError(err, "permission_groups")
	}
	if taken > 0 {
		return ErrPermissionGroupNameTaken
	}
	return nil
}

func logPermissionChange(tx *gorm.DB, entry models.PermissionChangeLog, oldValue, newValue any) error {
	var err error
	if entry.OldValue, err = logValue(oldValue); err != nil {
		return err
	}
	if entry.NewValue, err = logValue(newValue); err != nil {
		return err
	}
	if err := tx.Create(&entry).Error; err != nil {
		return newCreateDBError(err, "permission_change_log")
	}
	return nil
}

// logValue is v as JSON, and nil for nil.
func logValue(v any) (*string, error) {
	if v == nil {
		return nil, nil
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil, newCreateDBError(err, "permission_change_log")
	}
	s := string(b)
	return &s, nil
}

func groupLogValue(g models.PermissionGroup) map[string]any {
	return map[string]any{"name": g.Name, "description": g.Description}
}

func screenLogValue(s models.PermissionScreen) map[string]any {
	return map[string]any{"title": s.Title, "description": s.Description, "enforced": s.Enforced}
}

// sortedScreens is grants' screens in order, so changes are made and logged
// in the same order every time.
func sortedScreens(grants map[permissions.Screen]permissions.Grant) []permissions.Screen {
	screens := make([]permissions.Screen, 0, len(grants))
	for s := range grants {
		screens = append(screens, s)
	}
	slices.Sort(screens)
	return screens
}

// seedTestPermissionScreens adds the screens migration 00081 adds, all
// switched off. The SQLite test DB never runs the SQL migrations.
func (db *DB) seedTestPermissionScreens() {
	for _, name := range permissions.All {
		if err := db.Create(&models.PermissionScreen{Name: name, Title: string(name)}).Error; err != nil {
			logrus.Fatalf("Failed to create permission screen: %v", err)
		}
	}
}
