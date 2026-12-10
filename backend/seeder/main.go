package main

import (
	"context"
	"fmt"
	"log"
	"math/rand"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/UnlockedLabs/unlocked-core/backend/src/handlers"
	"github.com/UnlockedLabs/unlocked-core/backend/src/models"
	"github.com/UnlockedLabs/unlocked-core/backend/src/modules/module"
	"github.com/UnlockedLabs/unlocked-core/backend/src/modules/registry"

	"github.com/UnlockedLabs/unlocked-contracts/permissions"
	"github.com/go-faker/faker/v4"
	"github.com/joho/godotenv"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

const (
	SystemBatchID  = 99999
	SystemBatchUID = "system_batch"
)

func main() {
	err := godotenv.Load()
	if err != nil {
		log.Printf("Error loading .env file: %v", err)
	}
	// The seeder writes core's tables and the modules', and a module with its
	// own schema keeps its tables there, so its connection looks in all of them.
	schemas := []string{"public"}
	for _, m := range registry.All() {
		if s, ok := m.(module.Schema); ok {
			schemas = append(schemas, s.Schema())
		}
	}
	dsn := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=prefer search_path=%s",
		os.Getenv("DB_HOST"), os.Getenv("DB_PORT"), os.Getenv("DB_USER"), os.Getenv("DB_PASSWORD"), os.Getenv("DB_NAME"), strings.Join(schemas, ","))
	db, err := gorm.Open(postgres.New(postgres.Config{
		DSN: dsn,
	}), &gorm.Config{})
	if err != nil {
		log.Fatalf("Failed to connect to the PostgreSQL database: %v", err)
	}
	seedTestData(db)
}

func seedTestData(db *gorm.DB) {
	// isTesting is false because this needs to seed real users w/ kratos
	testServer := handlers.NewServer(false, context.Background())
	var systemUser models.User
	systemUserID := uint(SystemBatchID)
	if err := db.Where("username = ?", SystemBatchUID).First(&systemUser).Error; err == nil {
		systemUserID = systemUser.ID
	}
	// Core's rows read the user who created them from models.UserIDKey.
	db = db.WithContext(context.WithValue(context.Background(), models.UserIDKey, systemUserID))

	facilities := []models.Facility{
		{
			Name:     "BCF",
			Timezone: "America/New_York",
		},
		{
			Name:     "Potosi Correctional Facility",
			Timezone: "America/Chicago",
		},
	}
	for idx := range facilities {
		if err := db.Create(&facilities[idx]).Error; err != nil {
			log.Printf("Failed to create facility: %v", err)
		}
	}
	// Residents live at institutions, never at Central Office.
	facilities = []models.Facility{}
	err := db.Where("location_type = ?", models.Institution).Find(&facilities).Error
	if err != nil {
		log.Printf("Failed to get facilities: %v", err)
	}
	users := generateFakeUsers(facilities)
	for idx := range users {
		log.Printf("Creating user %s", users[idx].Username)
		if err := db.Create(&users[idx]).Error; err != nil {
			log.Printf("Failed to create user: %v", err)
		}
		if err := testServer.HandleCreateUserKratos(users[idx].Username, "ChangeMe!"); err != nil {
			log.Fatalf("unable to create test user in kratos")
		}
		// No ProviderUserMapping is seeded on purpose. A mapping with a made-up
		// external_user_id makes a resident look linked to a provider account that does not
		// exist, and GetUnmappedUsers then hides them from the list you would use to link
		// them for real. Link users by hand against a live provider instead.
	}
	createUserSessionActivity(db, users)
	seedReadOnlyGroup(db)
	seedAdmins(db, testServer)
}

const readOnlyGroup = "Read Only"

// readOnlyScreens are the screens the Read Only group can view. It leaves out
// reports, Program and Platform Insights, costs and the screens that manage
// groups.
var readOnlyScreens = []permissions.Screen{
	permissions.Programs, permissions.Classes, permissions.Schedule, permissions.Enrollments, permissions.Attendance,
	permissions.SecurityUsers, permissions.Facilities, permissions.Residents, permissions.ResidentProfile,
	permissions.KnowledgeCenter, permissions.KnowledgeCenterInsights, permissions.LearningPlatforms,
}

// seedReadOnlyGroup adds the Read Only group, which can view readOnlyScreens
// and change nothing. A group that already exists is left alone.
func seedReadOnlyGroup(db *gorm.DB) {
	var existing int64
	if err := db.Model(&models.PermissionGroup{}).Where("name = ?", readOnlyGroup).Count(&existing).Error; err != nil {
		log.Fatalf("Failed to look up group %s: %v", readOnlyGroup, err)
	}
	if existing > 0 {
		log.Printf("Group %s already exists", readOnlyGroup)
		return
	}
	description := "View only, on every page but reports, Program and Platform Insights, costs and group management"
	group := models.PermissionGroup{Name: readOnlyGroup, Description: &description}
	log.Printf("Creating group %s", group.Name)
	if err := db.Create(&group).Error; err != nil {
		log.Fatalf("Failed to create group %s: %v", group.Name, err)
	}
	for _, screen := range readOnlyScreens {
		if err := db.Create(&models.PermissionGroupScreen{GroupID: group.ID, ScreenName: screen}).Error; err != nil {
			log.Fatalf("Failed to let %s view %s: %v", group.Name, screen, err)
		}
	}
}

// sampleAdmin is an admin the seeder adds, named as in the developer test guide.
type sampleAdmin struct {
	username, facility, group string
}

var sampleAdmins = []sampleAdmin{
	{"office.super1", "Central Office", "Central Office Super Users"},
	{"office.super2", "Central Office", "Central Office Super Users"},
	{"office.super3", "Central Office", "Central Office Super Users"},
	{"office.super4", "Central Office", "Central Office Super Users"},
	{"office.super5", "Central Office", "Central Office Super Users"},
	{"office.coord", "Central Office", "Program Coordinators"},
	{"office.viewer", "Central Office", readOnlyGroup},
	{"bcf.super1", "BCF", "Institution Super Users"},
	{"bcf.super2", "BCF", "Institution Super Users"},
	{"bcf.super3", "BCF", "Institution Super Users"},
	{"bcf.coord", "BCF", "Program Coordinators"},
	{"bcf.viewer", "BCF", readOnlyGroup},
	{"potosi.super1", "Potosi Correctional Facility", "Institution Super Users"},
	{"potosi.super2", "Potosi Correctional Facility", "Institution Super Users"},
	{"potosi.coord", "Potosi Correctional Facility", "Program Coordinators"},
}

// seedAdmins adds the sample admins, each in their group, with the password
// ChangeMe!. An admin who already exists is left alone.
func seedAdmins(db *gorm.DB, testServer *handlers.Server) {
	for _, sample := range sampleAdmins {
		var existing int64
		if err := db.Model(&models.User{}).Where("username = ?", sample.username).Count(&existing).Error; err != nil {
			log.Fatalf("Failed to look up admin %s: %v", sample.username, err)
		}
		if existing > 0 {
			log.Printf("Admin %s already exists", sample.username)
			continue
		}
		var facility models.Facility
		if err := db.Where("name = ?", sample.facility).Order("id").First(&facility).Error; err != nil {
			log.Fatalf("Failed to find facility %s: %v", sample.facility, err)
		}
		var group models.PermissionGroup
		if err := db.Where("name = ?", sample.group).First(&group).Error; err != nil {
			log.Fatalf("Failed to find group %s: %v", sample.group, err)
		}
		admin := models.User{
			Username:   sample.username,
			NameFirst:  faker.FirstName(),
			NameLast:   faker.LastName(),
			Email:      sample.username + "@unlocked.test",
			Role:       models.FacilityAdmin,
			FacilityID: facility.ID,
		}
		log.Printf("Creating admin %s", admin.Username)
		if err := db.Create(&admin).Error; err != nil {
			log.Fatalf("Failed to create admin %s: %v", admin.Username, err)
		}
		if err := db.Create(&models.PermissionGroupUser{GroupID: group.ID, UserID: admin.ID}).Error; err != nil {
			log.Fatalf("Failed to add admin %s to %s: %v", admin.Username, group.Name, err)
		}
		if err := testServer.HandleCreateUserKratos(admin.Username, "ChangeMe!"); err != nil {
			log.Fatalf("unable to create admin %s in kratos", admin.Username)
		}
	}
}

func createUserSessionActivity(db *gorm.DB, dbUsers []models.User) {
	now := time.Now()
	threeMonthsInPast := now.AddDate(0, -3, 0)
	for _, user := range dbUsers {
		burstCount := rand.Intn(6) + 3 // 3–8 session bursts
		for range burstCount {
			base := threeMonthsInPast.Add(time.Duration(rand.Intn(90*24)) * time.Hour)
			sessionsInBurst := rand.Intn(4) + 1
			for j := range sessionsInBurst {
				start := base.Add(time.Duration(j*2) * time.Hour)
				duration := time.Duration(rand.Intn(60)+15) * time.Minute
				end := start.Add(duration)
				userSessionTracking := models.UserSessionTracking{
					UserID:         user.ID,
					SessionStartTS: start,
					SessionEndTS:   end,
					SessionID:      fmt.Sprintf("%s-%d", start.Format("20060102"), rand.Intn(10000)),
				}
				if err := db.Create(&userSessionTracking).Error; err != nil {
					log.Printf("Failed to create userSessionTracking: %v", err)
				}
			}
		}
	}
}

func generateFakeUsers(facilities []models.Facility) []models.User {
	users := make([]models.User, 0, 30)
	for range 30 {
		facility := facilities[rand.Intn(len(facilities))]
		first := faker.FirstName()
		last := faker.LastName()
		username := strings.ToLower(fmt.Sprintf("%s.%s%d", first, last, rand.Intn(1000)))
		email := fmt.Sprintf("%s@unlocked.test", username)
		user := models.User{
			Username:   username,
			NameFirst:  first,
			NameLast:   last,
			Email:      email,
			Role:       "student",
			FacilityID: facility.ID,
			DocID:      models.StringPtr(strconv.Itoa(rand.Intn(100000))),
		}
		users = append(users, user)
	}
	return users
}
