package models

import (
	"testing"

	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/stretchr/testify/assert"
)

// A user can do on a screen whatever any of their groups allows there.
func TestEffectivePermissions(t *testing.T) {
	tests := []struct {
		name string
		rows []PermissionGroupScreen
		want map[permissions.Screen]permissions.Grant
	}{
		{
			name: "no groups, no screens",
			rows: nil,
			want: map[permissions.Screen]permissions.Grant{},
		},
		{
			name: "a screen with no flags is view only",
			rows: []PermissionGroupScreen{{GroupID: 1, ScreenName: permissions.Programs}},
			want: map[permissions.Screen]permissions.Grant{permissions.Programs: {}},
		},
		{
			name: "flags from two groups add up",
			rows: []PermissionGroupScreen{
				{GroupID: 1, ScreenName: permissions.Classes, CanAdd: true},
				{GroupID: 2, ScreenName: permissions.Classes, CanEdit: true},
			},
			want: map[permissions.Screen]permissions.Grant{permissions.Classes: {Add: true, Edit: true}},
		},
		{
			name: "a group without a flag doesn't take it away",
			rows: []PermissionGroupScreen{
				{GroupID: 1, ScreenName: permissions.Attendance, CanDelete: true},
				{GroupID: 2, ScreenName: permissions.Attendance},
			},
			want: map[permissions.Screen]permissions.Grant{permissions.Attendance: {Delete: true}},
		},
		{
			name: "screens stay separate",
			rows: []PermissionGroupScreen{
				{GroupID: 1, ScreenName: permissions.Programs, CanEdit: true},
				{GroupID: 1, ScreenName: permissions.Reports},
			},
			want: map[permissions.Screen]permissions.Grant{permissions.Programs: {Edit: true}, permissions.Reports: {}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, EffectivePermissions(tt.rows))
		})
	}
}

// Holding access means having every screen and action, not just some.
func TestHoldsAll(t *testing.T) {
	full := permissions.Grant{Add: true, Edit: true, Delete: true}
	have := map[permissions.Screen]permissions.Grant{permissions.Programs: full, permissions.Classes: {Edit: true}}
	tests := []struct {
		name string
		want map[permissions.Screen]permissions.Grant
		held bool
	}{
		{"nothing", nil, true},
		{"the same", have, true},
		{"view of a held screen", map[permissions.Screen]permissions.Grant{permissions.Classes: {}}, true},
		{"an action not held", map[permissions.Screen]permissions.Grant{permissions.Classes: {Delete: true}}, false},
		{"a screen not held", map[permissions.Screen]permissions.Grant{permissions.Schedule: {}}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.held, HoldsAll(have, tt.want))
		})
	}
}
