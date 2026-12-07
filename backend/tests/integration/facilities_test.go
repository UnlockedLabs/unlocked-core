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
// locations unless they ask for every location, and a location in use can't
// become one. Only system admins choose a location's type.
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
	updateAs := func(claims *handlers.Claims, f *models.Facility, location models.LocationType) *Response[models.Facility] {
		body := models.Facility{Name: f.Name, Timezone: f.Timezone, LocationType: location}
		return NewRequest[models.Facility](env.Client, t, http.MethodPatch, fmt.Sprintf("/api/facilities/%d", f.ID), body).
			WithTestClaims(claims).Do()
	}
	update := func(f *models.Facility, location models.LocationType) *Response[models.Facility] {
		return updateAs(admin, f, location)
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
	t.Run("a location with residents can't become A", func(t *testing.T) {
		update(withResidents, models.AdminLocation).ExpectStatus(http.StatusBadRequest)
		require.Equal(t, models.Institution, locationType(withResidents.ID))
	})
	t.Run("a location with programs can't become A", func(t *testing.T) {
		update(withPrograms, models.AdminLocation).ExpectStatus(http.StatusBadRequest)
		require.Equal(t, models.Institution, locationType(withPrograms.ID))
	})
	t.Run("an unused location can become A and back", func(t *testing.T) {
		update(empty, models.AdminLocation).ExpectStatus(http.StatusOK)
		require.Equal(t, models.AdminLocation, locationType(empty.ID))
		update(empty, models.Institution).ExpectStatus(http.StatusOK)
		require.Equal(t, models.Institution, locationType(empty.ID))
	})
	t.Run("an unknown type is refused", func(t *testing.T) {
		update(empty, "X").ExpectStatus(http.StatusBadRequest)
		require.Equal(t, models.Institution, locationType(empty.ID))
	})
	t.Run("only system admins choose a location's type", func(t *testing.T) {
		officeAdmin, err := env.CreateTestUser("officeadmin", models.FacilityAdmin, office.ID, "")
		require.NoError(t, err)
		claims := &handlers.Claims{UserID: officeAdmin.ID, Role: models.FacilityAdmin, FacilityID: office.ID, LocationType: models.AdminLocation}
		create := func(name string, location models.LocationType) *Response[models.Facility] {
			body := models.Facility{Name: name, Timezone: "America/Chicago", LocationType: location}
			return NewRequest[models.Facility](env.Client, t, http.MethodPost, "/api/facilities", body).WithTestClaims(claims).Do()
		}

		create("East", models.Institution).ExpectStatus(http.StatusCreated)
		create("Regional Office", models.AdminLocation).ExpectStatus(http.StatusForbidden)
		updateAs(claims, empty, models.Institution).ExpectStatus(http.StatusOK)
		updateAs(claims, empty, "").ExpectStatus(http.StatusOK)
		updateAs(claims, empty, models.AdminLocation).ExpectStatus(http.StatusForbidden)
		require.Equal(t, models.Institution, locationType(empty.ID))
		updateAs(claims, office, models.Institution).ExpectStatus(http.StatusForbidden)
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
// last one can't be deleted or made an institution.
func TestLastAdminLocationStays(t *testing.T) {
	env := SetupTestEnv(t)
	defer env.CleanupTestEnv()
	admin := &handlers.Claims{Role: models.SystemAdmin}

	var central models.Facility
	require.NoError(t, env.DB.First(&central, 1).Error)
	require.Equal(t, "Central Office", central.Name)
	require.Equal(t, models.AdminLocation, central.LocationType)
	regional, err := env.CreateTestFacility("Regional Office")
	require.NoError(t, err)
	require.NoError(t, env.DB.Model(regional).Update("location_type", models.AdminLocation).Error)

	retype := func(f *models.Facility, location models.LocationType) *Response[models.Facility] {
		body := models.Facility{Name: f.Name, Timezone: f.Timezone, LocationType: location}
		return NewRequest[models.Facility](env.Client, t, http.MethodPatch, fmt.Sprintf("/api/facilities/%d", f.ID), body).
			WithTestClaims(admin).Do()
	}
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

	t.Run("one of two can become an institution", func(t *testing.T) {
		require.False(t, onlyAdminLocation(regional))
		retype(&central, models.Institution).ExpectStatus(http.StatusOK)
	})
	t.Run("the last one can't become an institution", func(t *testing.T) {
		retype(regional, models.Institution).ExpectStatus(http.StatusBadRequest)
		var stored models.Facility
		require.NoError(t, env.DB.First(&stored, regional.ID).Error)
		require.Equal(t, models.AdminLocation, stored.LocationType)
	})
	t.Run("the last one can't be deleted", func(t *testing.T) {
		require.True(t, onlyAdminLocation(regional))
		row := listed(regional)
		require.True(t, row.OnlyAdminLocation)
		require.False(t, row.CanDelete)
		NewRequest[any](env.Client, t, http.MethodDelete, fmt.Sprintf("/api/facilities/%d", regional.ID), nil).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusConflict)
	})
	t.Run("once there's another, it can be deleted", func(t *testing.T) {
		retype(&central, models.AdminLocation).ExpectStatus(http.StatusOK)
		require.False(t, onlyAdminLocation(regional))
		require.True(t, listed(regional).CanDelete)
		NewRequest[any](env.Client, t, http.MethodDelete, fmt.Sprintf("/api/facilities/%d", regional.ID), nil).
			WithTestClaims(admin).Do().ExpectStatus(http.StatusNoContent)
	})
}
