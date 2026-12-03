package integration

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/UnlockedLabs/unlocked-core/backend/src/handlers"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	programsapi "github.com/UnlockedLabs/unlocked-contracts/programs"
	"github.com/stretchr/testify/require"
)

var (
	env *TestEnv
)

func TestGetFacilityHandler(t *testing.T) {
	env = SetupTestEnv(t)
	defer env.CleanupTestEnv()

	t.Run("Get facilities when facilities exists", func(t *testing.T) {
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

// Residents, programs and classes belong to institutions, so lists leave out O
// locations unless they ask for every location, and a location in use can't
// become one.
func TestFacilityLocationTypes(t *testing.T) {
	env = SetupTestEnv(t)
	defer env.CleanupTestEnv()
	admin := &handlers.Claims{Role: models.SystemAdmin}

	office, err := env.CreateTestFacility("Central Office")
	require.NoError(t, err)
	require.NoError(t, env.DB.Model(office).Update("location_type", models.OtherLocation).Error)
	withResidents, err := env.CreateTestFacility("North")
	require.NoError(t, err)
	_, err = env.CreateTestUser("northres", models.Student, withResidents.ID, "N1")
	require.NoError(t, err)
	withPrograms, err := env.CreateTestFacility("South")
	require.NoError(t, err)
	env.Programs.set(func(f *fakePrograms) {
		f.facilityPrograms = map[uint]programsapi.FacilityPrograms{withPrograms.ID: {Programs: 1}}
	})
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

	t.Run("lists leave out O locations", func(t *testing.T) {
		types := listed("/api/facilities?per_page=100")
		require.NotContains(t, types, "Central Office")
		require.Equal(t, models.Institution, types["North"])
	})
	t.Run("all_locations includes them", func(t *testing.T) {
		require.Equal(t, models.OtherLocation, listed("/api/facilities?per_page=100&all_locations=true")["Central Office"])
	})
	t.Run("an update that doesn't name a type keeps it", func(t *testing.T) {
		update(office, "").ExpectStatus(http.StatusOK)
		require.Equal(t, models.OtherLocation, locationType(office.ID))
	})
	t.Run("a location with residents can't become O", func(t *testing.T) {
		update(withResidents, models.OtherLocation).ExpectStatus(http.StatusBadRequest)
		require.Equal(t, models.Institution, locationType(withResidents.ID))
	})
	t.Run("a location with programs can't become O", func(t *testing.T) {
		update(withPrograms, models.OtherLocation).ExpectStatus(http.StatusBadRequest)
		require.Equal(t, models.Institution, locationType(withPrograms.ID))
	})
	t.Run("an unused location can become O and back", func(t *testing.T) {
		update(empty, models.OtherLocation).ExpectStatus(http.StatusOK)
		require.Equal(t, models.OtherLocation, locationType(empty.ID))
		update(empty, models.Institution).ExpectStatus(http.StatusOK)
		require.Equal(t, models.Institution, locationType(empty.ID))
	})
	t.Run("an unknown type is refused", func(t *testing.T) {
		update(empty, "X").ExpectStatus(http.StatusBadRequest)
		require.Equal(t, models.Institution, locationType(empty.ID))
	})
}
