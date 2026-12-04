package integration

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/handlers"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestGetTotalAdmins verifies the staff-account count that backs the
// "N staff accounts · not counted" sub-label on the Registered Residents card:
// only admin/staff roles are counted, residents are excluded, and the count is
// scoped to the requested facility.
func TestGetTotalAdmins(t *testing.T) {
	env := SetupTestEnv(t)
	defer env.CleanupTestEnv()

	facility, err := env.CreateTestFacility("Staff Count Facility")
	require.NoError(t, err)
	otherFacility, err := env.CreateTestFacility("Other Facility")
	require.NoError(t, err)

	// Residents at the facility — must NOT be counted as staff.
	_, err = env.CreateTestUser("res1", models.Student, facility.ID, "r1")
	require.NoError(t, err)
	_, err = env.CreateTestUser("res2", models.Student, facility.ID, "r2")
	require.NoError(t, err)

	// Staff at the facility — counted.
	_, err = env.CreateTestUser("fadmin1", models.FacilityAdmin, facility.ID, "")
	require.NoError(t, err)
	_, err = env.CreateTestUser("fadmin2", models.FacilityAdmin, facility.ID, "")
	require.NoError(t, err)
	_, err = env.CreateTestUser("dadmin", models.DepartmentAdmin, facility.ID, "")
	require.NoError(t, err)

	// System admin at the facility — platform-wide operator, NOT facility staff,
	// so it must be excluded from the count.
	_, err = env.CreateTestUser("sysadmin", models.SystemAdmin, facility.ID, "")
	require.NoError(t, err)

	// Staff at a different facility — must be excluded when scoped.
	_, err = env.CreateTestUser("otheradmin", models.FacilityAdmin, otherFacility.ID, "")
	require.NoError(t, err)

	args := &models.QueryContext{Ctx: context.Background()}

	scoped, err := env.DB.GetTotalAdmins(args, &facility.ID)
	require.NoError(t, err)
	require.Equal(t, int64(3), scoped, "should count only the 3 facility/department staff at the scoped facility, excluding residents, system admins, and other-facility staff")

	// Residents are still counted as residents, never as staff.
	residents, err := env.DB.GetTotalUsers(args, &facility.ID)
	require.NoError(t, err)
	require.Equal(t, int64(2), residents, "resident total should be unaffected by staff accounts")
}

// An admin at an institution sees only their own facility's numbers, whatever
// facility they ask for. Admins who see every facility get the one they ask
// for, or all of them. The department metrics and admin-layer2 routes cache in
// NATS, which tests don't have; they choose the facility with
// resolveFacilityFilter, which TestResolveFacilityFilter covers.
func TestDashboardsStayAtOwnFacility(t *testing.T) {
	env := SetupTestEnv(t)
	defer env.CleanupTestEnv()

	north, err := env.CreateTestFacility("North")
	require.NoError(t, err)
	south, err := env.CreateTestFacility("South")
	require.NoError(t, err)
	for i, facility := range []uint{north.ID, north.ID, south.ID, south.ID, south.ID} {
		_, err := env.CreateTestUser(fmt.Sprintf("dashres%d", i), models.Student, facility, fmt.Sprintf("D%d", i))
		require.NoError(t, err)
	}
	northAdmin := &handlers.Claims{Role: models.FacilityAdmin, FacilityID: north.ID, FacilityName: "North", LocationType: models.Institution}
	officeAdmin := &handlers.Claims{Role: models.FacilityAdmin, FacilityID: 1, LocationType: models.AdminLocation}
	own, other := strconv.Itoa(int(north.ID)), strconv.Itoa(int(south.ID))

	for _, tt := range []struct {
		name   string
		claims *handlers.Claims
		query  string
		want   string
	}{
		{"an institution's admin asking for another facility", northAdmin, other, own},
		{"an institution's admin asking for all", northAdmin, "all", own},
		{"an office admin asking for a facility", officeAdmin, other, other},
		{"an office admin asking for all", officeAdmin, "all", "all"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			stats := NewRequest[struct {
				Total int64 `json:"total"`
			}](env.Client, t, http.MethodGet, "/api/users/stats?facility_id="+strings.Replace(tt.query, "all", "", 1), nil).
				WithTestClaims(tt.claims).Do().ExpectStatus(http.StatusOK).GetData()
			wantResidents := map[string]int64{own: 2, other: 3}[tt.want]
			if tt.want == "all" {
				assert.GreaterOrEqual(t, stats.Total, int64(5))
			} else {
				assert.Equal(t, wantResidents, stats.Total, "users/stats")
			}

			before := len(env.Programs.classMetricsFacilities())
			NewRequest[any](env.Client, t, http.MethodGet, "/api/dashboard/class-metrics?facility="+tt.query, nil).
				WithTestClaims(tt.claims).Do().ExpectStatus(http.StatusOK)
			assert.Equal(t, tt.want, env.Programs.classMetricsFacilities()[before], "class-metrics")
		})
	}
}
