package models

import (
	"time"

	"github.com/UnlockedLabs/unlocked-contracts/permissions"
)

type (
	// PermissionScreen is a part of the app an admin can grant access to. Its
	// permissions are checked only while Enforced is on.
	PermissionScreen struct {
		Name         permissions.Screen `json:"name" gorm:"primaryKey;size:64"`
		Title        string             `json:"title" gorm:"not null;size:255"`
		Description  *string            `json:"description"`
		Enforced     bool               `json:"enforced" gorm:"not null;default:false"`
		CreatedAt    time.Time          `json:"created_at"`
		UpdatedAt    time.Time          `json:"updated_at"`
		UpdateUserID *uint              `json:"update_user_id"`
	}

	// PermissionGroup is a role an admin names, such as "Program Coordinator".
	PermissionGroup struct {
		ID           uint      `json:"id" gorm:"primaryKey"`
		Name         string    `json:"name" gorm:"not null;size:255"`
		Description  *string   `json:"description"`
		CreatedAt    time.Time `json:"created_at"`
		UpdatedAt    time.Time `json:"updated_at"`
		CreateUserID *uint     `json:"create_user_id"`
		UpdateUserID *uint     `json:"update_user_id"`
	}

	// PermissionGroupScreen is what a group may do on a screen. The row itself
	// grants view.
	PermissionGroupScreen struct {
		GroupID      uint               `json:"group_id" gorm:"primaryKey"`
		ScreenName   permissions.Screen `json:"screen_name" gorm:"primaryKey;size:64"`
		CanAdd       bool               `json:"can_add" gorm:"not null;default:false"`
		CanEdit      bool               `json:"can_edit" gorm:"not null;default:false"`
		CanDelete    bool               `json:"can_delete" gorm:"not null;default:false"`
		CreatedAt    time.Time          `json:"created_at"`
		UpdatedAt    time.Time          `json:"updated_at"`
		CreateUserID *uint              `json:"create_user_id"`
		UpdateUserID *uint              `json:"update_user_id"`
	}

	// PermissionGroupUser makes a user a member of a group.
	PermissionGroupUser struct {
		GroupID      uint      `json:"group_id" gorm:"primaryKey"`
		UserID       uint      `json:"user_id" gorm:"primaryKey;index"`
		CreatedAt    time.Time `json:"created_at"`
		CreateUserID *uint     `json:"create_user_id"`
	}

	// PermissionChangeLog is one change an admin made to permissions. OldValue
	// and NewValue are JSON.
	PermissionChangeLog struct {
		ID         uint                `json:"id" gorm:"primaryKey"`
		CreatedAt  time.Time           `json:"created_at"`
		AdminID    *uint               `json:"admin_id"`
		Action     PermissionChange    `json:"action" gorm:"not null;size:64"`
		GroupID    *uint               `json:"group_id"`
		ScreenName *permissions.Screen `json:"screen_name" gorm:"size:64"`
		UserID     *uint               `json:"user_id"`
		OldValue   *string             `json:"old_value" gorm:"type:jsonb"`
		NewValue   *string             `json:"new_value" gorm:"type:jsonb"`
	}

	// PermissionGroupSummary is a group in the group list.
	PermissionGroupSummary struct {
		PermissionGroup
		ScreenCount int `json:"screen_count"`
		MemberCount int `json:"member_count"`
		// CanGive is whether the caller holds all the group allows, so may
		// put admins in it.
		CanGive bool `json:"can_give" gorm:"-"`
	}

	// GroupScreenRow is one screen in a group, as the group's screen grid
	// shows it.
	GroupScreenRow struct {
		ScreenName  permissions.Screen `json:"screen_name"`
		Title       string             `json:"title"`
		Description *string            `json:"description"`
		CanAdd      bool               `json:"can_add"`
		CanEdit     bool               `json:"can_edit"`
		CanDelete   bool               `json:"can_delete"`
	}

	// UserPermissionGroup is a group and whether one user is in it.
	UserPermissionGroup struct {
		ID          uint    `json:"id"`
		Name        string  `json:"name"`
		Description *string `json:"description"`
		Member      bool    `json:"member"`
		// CanGive is whether the caller holds all the group allows, so may
		// add or remove it.
		CanGive bool `json:"can_give" gorm:"-"`
	}

	// GroupName is a group's id and name, for listing a user's groups.
	GroupName struct {
		ID   uint   `json:"id"`
		Name string `json:"name"`
	}

	// PermissionChange names what a PermissionChangeLog row records.
	PermissionChange string
)

const (
	GroupCreated       PermissionChange = "group_created"
	GroupUpdated       PermissionChange = "group_updated"
	GroupDeleted       PermissionChange = "group_deleted"
	GroupScreenAdded   PermissionChange = "group_screen_added"
	GroupScreenUpdated PermissionChange = "group_screen_updated"
	GroupScreenRemoved PermissionChange = "group_screen_removed"
	GroupUserAdded     PermissionChange = "group_user_added"
	GroupUserRemoved   PermissionChange = "group_user_removed"
	ScreenCreated      PermissionChange = "screen_created"
	ScreenUpdated      PermissionChange = "screen_updated"
)

func (PermissionScreen) TableName() string      { return "permission_screens" }
func (PermissionGroup) TableName() string       { return "permission_groups" }
func (PermissionGroupScreen) TableName() string { return "permission_group_screens" }
func (PermissionGroupUser) TableName() string   { return "permission_group_users" }
func (PermissionChangeLog) TableName() string   { return "permission_change_log" }

// Grant is the row's flags as unlocked-contracts' permissions.Grant.
func (s PermissionGroupScreen) Grant() permissions.Grant {
	return permissions.Grant{Add: s.CanAdd, Edit: s.CanEdit, Delete: s.CanDelete}
}

// EffectivePermissions is what a user may do with every group's screens
// combined: a screen any group has, with each action any group allows on it.
func EffectivePermissions(rows []PermissionGroupScreen) map[permissions.Screen]permissions.Grant {
	effective := make(map[permissions.Screen]permissions.Grant, len(rows))
	for _, row := range rows {
		g := effective[row.ScreenName]
		g.Add = g.Add || row.CanAdd
		g.Edit = g.Edit || row.CanEdit
		g.Delete = g.Delete || row.CanDelete
		effective[row.ScreenName] = g
	}
	return effective
}

// HoldsAll reports whether have allows everything want does, screen by screen.
func HoldsAll(have, want map[permissions.Screen]permissions.Grant) bool {
	for screen, w := range want {
		h, ok := have[screen]
		if !ok || (w.Add && !h.Add) || (w.Edit && !h.Edit) || (w.Delete && !h.Delete) {
			return false
		}
	}
	return true
}
