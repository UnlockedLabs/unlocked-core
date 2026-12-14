package integration

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/handlers"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	"github.com/stretchr/testify/require"
)

var (
	env *TestEnv
)

func TestGetFacilityHandler(t *testing.T) {
	env = SetupTestEnv(t)
	defer env.CleanupTestEnv()

	t.Run("Get facilities when facilities exists", func(t *testing.T) {
		_, err := env.CreateTestFacility("North")
		require.NoError(t, err)
		var got []models.Facility

		resp := NewRequest[[]models.Facility](env.Client, t, http.MethodGet, "/api/facilities", nil).
			WithTestClaims(&handlers.Claims{Role: models.SystemAdmin}).
			Do().
			ExpectStatus(http.StatusOK)

		got = resp.GetData()

		require.GreaterOrEqual(t, len(got), 1)
	})

	t.Run("Get facility by id succeeds", func(t *testing.T) {
		facility, err := env.CreateTestFacility("Test Facility")
		require.NoError(t, err)

		var got models.Facility
		resp := NewRequest[models.Facility](env.Client, t, http.MethodGet, fmt.Sprintf("/api/facilities/%d", facility.ID), nil).
			WithTestClaims(&handlers.Claims{Role: models.SystemAdmin}).
			Do().
			ExpectStatus(http.StatusOK)

		got = resp.GetData()

		require.Equal(t, facility.ID, got.ID)
		require.Equal(t, facility.Name, got.Name)
	})
}

func TestCreateFacilityHandler(t *testing.T) {
	env = SetupTestEnv(t)
	defer env.CleanupTestEnv()

	t.Run("Create facility succeeds", func(t *testing.T) {
		facility := models.Facility{
			Name:     "Test Facility",
			Timezone: "America/Chicago",
		}

		var got models.Facility

		resp := NewRequest[models.Facility](env.Client, t, http.MethodPost, "/api/facilities", facility).
			WithTestClaims(&handlers.Claims{Role: models.SystemAdmin}).
			Do().
			ExpectStatus(http.StatusCreated)

		got = resp.GetData()

		require.NotZero(t, got.ID)
		require.Equal(t, facility.Name, got.Name)
	})

}

func TestUpdateFacilityHandler(t *testing.T) {
	env = SetupTestEnv(t)
	defer env.CleanupTestEnv()

	t.Run("Update facility succeeds", func(t *testing.T) {
		facility, err := env.CreateTestFacility("Test Facility")
		require.NoError(t, err)
		facility.Name = "Updated Facility"
		NewRequest[models.Facility](env.Client, t, http.MethodPatch, fmt.Sprintf("/api/facilities/%d", facility.ID), facility).
			WithTestClaims(&handlers.Claims{Role: models.SystemAdmin}).
			Do().
			ExpectStatus(http.StatusOK).
			ExpectMessage("facility updated successfully")
	})
}

// Residents, programs and classes belong to institutions, so lists leave out A
// locations unless they ask for every location. A location's type can't be
// chosen or changed: every facility added is an institution.
func TestFacilityLocationTypes(t *testing.T) {
	env = SetupTestEnv(t)
	defer env.CleanupTestEnv()
	admin := &handlers.Claims{Role: models.SystemAdmin}

	office, err := env.CreateTestFacility("Central Office")
	require.NoError(t, err)
	require.NoError(t, env.DB.Model(office).Update("location_type", models.AdminLocation).Error)
	withResidents, err := env.CreateTestFacility("North")
	require.NoError(t, err)
	_, err = env.CreateTestUser("northres", models.Student, withResidents.ID, "N1")
	require.NoError(t, err)
	empty, err := env.CreateTestFacility("West")
	require.NoError(t, err)

	listed := func(path string) map[string]models.LocationType {
		got := NewRequest[[]models.FacilityWithStats](env.Client, t, http.MethodGet, path, nil).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusOK).GetData()
		types := map[string]models.LocationType{}
		for _, f := range got {
			types[f.Name] = f.LocationType
		}
		return types
	}
	locationType := func(id uint) models.LocationType {
		var f models.Facility
		require.NoError(t, env.DB.First(&f, id).Error)
		return f.LocationType
	}
	update := func(f *models.Facility, location models.LocationType) *Response[models.Facility] {
		body := models.Facility{Name: f.Name, Timezone: f.Timezone, LocationType: location}
		return NewRequest[models.Facility](env.Client, t, http.MethodPatch, fmt.Sprintf("/api/facilities/%d", f.ID), body).
			WithTestClaims(admin).Do()
	}

	t.Run("lists leave out A locations", func(t *testing.T) {
		types := listed("/api/facilities?per_page=100")
		require.NotContains(t, types, "Central Office")
		require.Equal(t, models.Institution, types["North"])
	})
	t.Run("all_locations includes them", func(t *testing.T) {
		require.Equal(t, models.AdminLocation, listed("/api/facilities?per_page=100&all_locations=true")["Central Office"])
	})
	t.Run("an update that doesn't name a type keeps it", func(t *testing.T) {
		update(office, "").ExpectStatus(http.StatusOK)
		require.Equal(t, models.AdminLocation, locationType(office.ID))
	})
	t.Run("a new facility is an institution whatever type is sent", func(t *testing.T) {
		body := models.Facility{Name: "Regional Office", Timezone: "America/Chicago", LocationType: models.AdminLocation}
		created := NewRequest[models.Facility](env.Client, t, http.MethodPost, "/api/facilities", body).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusCreated).GetData()
		require.Equal(t, models.Institution, locationType(created.ID))
	})
	t.Run("an update can't change a type", func(t *testing.T) {
		update(empty, models.AdminLocation).ExpectStatus(http.StatusOK)
		require.Equal(t, models.Institution, locationType(empty.ID))
		update(office, models.Institution).ExpectStatus(http.StatusOK)
		require.Equal(t, models.AdminLocation, locationType(office.ID))
	})
	t.Run("Feature Control and the engagement comparison leave them out", func(t *testing.T) {
		args := models.QueryContext{Ctx: t.Context()}
		overview, err := env.DB.GetFacilityFeatureOverview(&args, nil, nil)
		require.NoError(t, err)
		var overviewIDs []uint
		for _, row := range overview {
			overviewIDs = append(overviewIDs, row.FacilityID)
		}
		require.Contains(t, overviewIDs, withResidents.ID)
		require.NotContains(t, overviewIDs, office.ID)

		engagement, err := env.DB.GetFacilityEngagementComparison(&args, nil, nil)
		require.NoError(t, err)
		var engagementIDs []uint
		for _, row := range engagement {
			engagementIDs = append(engagementIDs, row.FacilityID)
		}
		require.Contains(t, engagementIDs, withResidents.ID)
		require.NotContains(t, engagementIDs, office.ID)
	})
}

// Admins who see every facility need an Admin location to belong to, so the
// last one can't be deleted.
func TestLastAdminLocationStays(t *testing.T) {
	env := SetupTestEnv(t)
	defer env.CleanupTestEnv()
	admin := &handlers.Claims{Role: models.SystemAdmin}

	var central models.Facility
	require.NoError(t, env.DB.First(&central, 1).Error)
	require.Equal(t, "Central Office", central.Name)
	require.Equal(t, models.AdminLocation, central.LocationType)

	onlyAdminLocation := func(f *models.Facility) bool {
		check := NewRequest[struct {
			Blockers models.FacilityBlockingChildren `json:"blockers"`
		}](env.Client, t, http.MethodGet, fmt.Sprintf("/api/facilities/%d/delete-check", f.ID), nil).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusOK).GetData()
		return check.Blockers.OnlyAdminLocation
	}
	listed := func(f *models.Facility) models.FacilityWithStats {
		got := NewRequest[[]models.FacilityWithStats](env.Client, t, http.MethodGet, "/api/facilities?per_page=100&all_locations=true", nil).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusOK).GetData()
		for _, row := range got {
			if row.ID == f.ID {
				return row
			}
		}
		t.Fatalf("facility %d not listed", f.ID)
		return models.FacilityWithStats{}
	}

	t.Run("the last one can't be deleted", func(t *testing.T) {
		require.True(t, onlyAdminLocation(&central))
		row := listed(&central)
		require.True(t, row.OnlyAdminLocation)
		require.False(t, row.CanDelete)
		NewRequest[any](env.Client, t, http.MethodDelete, fmt.Sprintf("/api/facilities/%d", central.ID), nil).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusConflict)
	})
	t.Run("once there's another, it can be deleted", func(t *testing.T) {
		regional, err := env.CreateTestFacility("Regional Office")
		require.NoError(t, err)
		require.NoError(t, env.DB.Model(regional).Update("location_type", models.AdminLocation).Error)
		require.False(t, onlyAdminLocation(regional))
		require.True(t, listed(regional).CanDelete)
		NewRequest[any](env.Client, t, http.MethodDelete, fmt.Sprintf("/api/facilities/%d", regional.ID), nil).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusNoContent)
	})
}
