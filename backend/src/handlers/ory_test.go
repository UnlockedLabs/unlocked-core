package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/UnlockedLabs/unlocked-core/backend/src/models"

	ory "github.com/ory/kratos-client-go"
	"github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const orphanID = "d02a3551-1111-2222-3333-444444444444"

func newKratosServer(t *testing.T) (*Server, *kratosFake, uint) {
	t.Helper()
	srv := newTestingServer()
	k := fakeKratos(t, srv, http.StatusCreated)
	return srv, k, createTestFacility(t, srv, "North")
}

func newRecoveryFixture(t *testing.T) (*Server, *kratosFake, *models.User) {
	t.Helper()
	srv, k, north := newKratosServer(t)
	return srv, k, createTestUser(t, srv, "calisio", models.FacilityAdmin, north)
}

// An identity nobody owns is set aside, not deleted, so the new user can have
// the username and the old account stays on record in Kratos.
func TestCreateKratosQuarantinesUnownedIdentity(t *testing.T) {
	srv, k, user := newRecoveryFixture(t)
	k.addIdentity(orphanID, "calisio")

	require.NoError(t, srv.HandleCreateUserKratosRecovering(user.Username, "Temp-pass-1"))

	orphan := k.identity(orphanID)
	require.NotNil(t, orphan, "the orphan must stay in Kratos")
	assert.Equal(t, "inactive", orphan["state"])
	assert.Equal(t, "calisio.orphaned.d02a3551", orphan["traits"].(map[string]any)["username"])
	assert.Equal(t, "Temp-pass-1", k.password(t))
	stored, err := srv.Db.GetUserByID(user.ID)
	require.NoError(t, err)
	assert.Equal(t, "kratos-1", models.FormatNullableString(stored.KratosID))
	assert.Equal(t, []string{
		"POST /admin/identities",
		"GET /admin/identities",
		"PUT /admin/identities/" + orphanID,
		"POST /admin/identities",
	}, k.calls[:4], "quarantine happens before the second create")
}

// An identity a live user holds must never be touched.
func TestCreateKratosLeavesOwnedIdentityAlone(t *testing.T) {
	srv, k, user := newRecoveryFixture(t)
	k.addIdentity(orphanID, "calisio")
	owner := createTestUser(t, srv, "someone.else", models.Student, user.FacilityID)
	owner.KratosID = models.StringPtr(orphanID)
	require.NoError(t, srv.Db.UpdateUser(owner))

	err := srv.HandleCreateUserKratosRecovering(user.Username, "Temp-pass-1")

	assert.ErrorIs(t, err, errKratosIdentityOwned)
	assert.Equal(t, "active", k.identity(orphanID)["state"])
	for _, call := range k.calls {
		assert.NotContains(t, call, "PUT", "no identity may be modified")
	}
}

// A 409 with no identity to explain it returns the create error unchanged.
func TestCreateKratosConflictWithNoIdentityFound(t *testing.T) {
	srv, k, user := newRecoveryFixture(t)
	k.addIdentity(orphanID, "calisio")
	k.hideFromList = true

	err := srv.HandleCreateUserKratosRecovering(user.Username, "Temp-pass-1")

	assert.Error(t, err)
	assert.NotErrorIs(t, err, errKratosIdentityOwned)
	for _, call := range k.calls {
		assert.NotContains(t, call, "PUT")
	}
}

// Startup seeding and the other plain callers keep their behavior: a conflict
// is an error, and nothing in Kratos is changed.
func TestCreateKratosWithoutRecoveryDoesNotQuarantine(t *testing.T) {
	srv, k, user := newRecoveryFixture(t)
	k.addIdentity(orphanID, "calisio")

	assert.Error(t, srv.HandleCreateUserKratos(user.Username, "Temp-pass-1"))

	assert.Equal(t, "active", k.identity(orphanID)["state"])
	assert.Equal(t, []string{"POST /admin/identities"}, k.calls)
}

// A user whose Kratos identity was never stored (the demo calisio case) can be
// reset: reset quarantines the orphan and creates the identity.
func TestResetPasswordRecoversUserWithNoKratosID(t *testing.T) {
	srv, k, user := newRecoveryFixture(t)
	k.addIdentity(orphanID, "calisio")
	admin := createTestUser(t, srv, "root", models.SystemAdmin, user.FacilityID)
	req := httptest.NewRequest(http.MethodPost, "/api/users/1/student-password", nil)
	req.SetPathValue("id", strconv.Itoa(int(user.ID)))
	req = req.WithContext(context.WithValue(req.Context(), ClaimsKey, &Claims{UserID: admin.ID, Role: models.SystemAdmin}))
	w := httptest.NewRecorder()

	require.NoError(t, srv.handleResetStudentPassword(w, req, sLog{f: logrus.Fields{}}))

	assert.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, "inactive", k.identity(orphanID)["state"])
	stored, err := srv.Db.GetUserByID(user.ID)
	require.NoError(t, err)
	assert.Equal(t, "kratos-1", models.FormatNullableString(stored.KratosID))
	var resp struct {
		Data map[string]string `json:"data"`
	}
	require.NoError(t, json.NewDecoder(w.Body).Decode(&resp))
	assert.Equal(t, resp.Data["temp_password"], k.password(t))
}

// Bulk reset shares the recovery, so a user with no stored identity is reset
// instead of reported as failed.
func TestBulkResetRecoversUserWithNoKratosID(t *testing.T) {
	srv, k, user := newRecoveryFixture(t)
	k.addIdentity(orphanID, "calisio")
	admin := createTestUser(t, srv, "root", models.SystemAdmin, user.FacilityID)
	body := fmt.Sprintf(`{"user_ids":[%d]}`, user.ID)
	req := httptest.NewRequest(http.MethodPost, "/api/users/student-password/bulk", strings.NewReader(body))
	req = req.WithContext(context.WithValue(req.Context(), ClaimsKey, &Claims{UserID: admin.ID, Role: models.SystemAdmin}))
	w := httptest.NewRecorder()

	require.NoError(t, srv.handleBulkResetPassword(w, req, sLog{f: logrus.Fields{}}))

	assert.Equal(t, "inactive", k.identity(orphanID)["state"])
	stored, err := srv.Db.GetUserByID(user.ID)
	require.NoError(t, err)
	assert.Equal(t, "kratos-1", models.FormatNullableString(stored.KratosID))
}

func createUserRequest(t *testing.T, srv *Server, facilityID uint, username string) (*httptest.ResponseRecorder, error) {
	t.Helper()
	admin := createTestUser(t, srv, "root", models.SystemAdmin, facilityID)
	group, err := srv.Db.CreatePermissionGroup(admin.ID, "Staff", nil)
	require.NoError(t, err)
	body := fmt.Sprintf(`{"user":{"username":%q,"name_first":"Cal","name_last":"Isio","email":"c@example.com","role":"facility_admin","facility_id":%d},"group_ids":[%d]}`, username, facilityID, group.ID)
	req := httptest.NewRequest(http.MethodPost, "/api/users", strings.NewReader(body))
	req = req.WithContext(context.WithValue(req.Context(), ClaimsKey, &Claims{UserID: admin.ID, Role: models.SystemAdmin}))
	w := httptest.NewRecorder()
	return w, srv.handleCreateUser(w, req, sLog{f: logrus.Fields{}})
}

// An orphan does not block creation: the admin gets a working temp password.
func TestCreateUserRecoversFromOrphanedIdentity(t *testing.T) {
	srv, k, facilityID := newKratosServer(t)
	k.addIdentity(orphanID, "calisio")

	w, err := createUserRequest(t, srv, facilityID, "calisio")

	require.NoError(t, err)
	assert.Equal(t, http.StatusCreated, w.Code)
	var resp struct {
		Data struct {
			TempPassword     string `json:"temp_password"`
			KratosRegistered bool   `json:"kratos_registered"`
		} `json:"data"`
	}
	require.NoError(t, json.NewDecoder(w.Body).Decode(&resp))
	assert.True(t, resp.Data.KratosRegistered)
	assert.Equal(t, resp.Data.TempPassword, k.password(t))
	assert.Equal(t, "inactive", k.identity(orphanID)["state"])
}

func resetRequest(t *testing.T, srv *Server, user *models.User) error {
	t.Helper()
	admin := createTestUser(t, srv, "root", models.SystemAdmin, user.FacilityID)
	req := httptest.NewRequest(http.MethodPost, "/api/users/1/student-password", nil)
	req.SetPathValue("id", strconv.Itoa(int(user.ID)))
	req = req.WithContext(context.WithValue(req.Context(), ClaimsKey, &Claims{UserID: admin.ID, Role: models.SystemAdmin}))
	return srv.handleResetStudentPassword(httptest.NewRecorder(), req, sLog{f: logrus.Fields{}})
}

// Every way a reset can fail shows the admin the same plain message.
func TestResetPasswordFailureMessage(t *testing.T) {
	want := "Unable to reset password at this time. Please try again later."
	assertPlain := func(t *testing.T, err error) {
		t.Helper()
		var svcErr serviceError
		require.ErrorAs(t, err, &svcErr)
		assert.Equal(t, want, svcErr.Message)
	}

	t.Run("the user cannot be loaded", func(t *testing.T) {
		srv, _, user := newRecoveryFixture(t)
		require.NoError(t, srv.Db.DeleteUser(int(user.ID)))
		assertPlain(t, resetRequest(t, srv, user))
	})
	t.Run("kratos refuses to create the identity", func(t *testing.T) {
		srv, _, user := newRecoveryFixture(t)
		fakeKratos(t, srv, http.StatusInternalServerError)
		assertPlain(t, resetRequest(t, srv, user))
	})
	t.Run("a live user holds the identity", func(t *testing.T) {
		srv, k, user := newRecoveryFixture(t)
		k.addIdentity(orphanID, "calisio")
		owner := createTestUser(t, srv, "someone.else", models.Student, user.FacilityID)
		owner.KratosID = models.StringPtr(orphanID)
		require.NoError(t, srv.Db.UpdateUser(owner))
		assertPlain(t, resetRequest(t, srv, user))
	})
	t.Run("kratos is unreachable for a registered user", func(t *testing.T) {
		srv, _, user := newRecoveryFixture(t)
		user.KratosID = models.StringPtr("kratos-1")
		require.NoError(t, srv.Db.UpdateUser(user))
		cfg := ory.NewConfiguration()
		cfg.Servers = ory.ServerConfigurations{{URL: "http://127.0.0.1:1"}}
		srv.OryClient = ory.NewAPIClient(cfg)
		assertPlain(t, resetRequest(t, srv, user))
	})
}

// Two resets of the same user must not leave the stored identity pointing at
// one that the other reset quarantined. The first reset is held after Kratos
// created its identity; the second reset runs while it waits.
func TestConcurrentResetsKeepTheActiveIdentity(t *testing.T) {
	srv, k, user := newRecoveryFixture(t)
	entered, release := k.holdFirstCreate()
	reset := func() error { return srv.HandleCreateUserKratosRecovering(user.Username, "Temp-pass-3") }
	first := make(chan error, 1)
	var secondErr error
	secondDone := make(chan struct{})

	go func() { first <- reset() }()
	<-entered
	go func() {
		secondErr = reset()
		close(secondDone)
	}()
	select {
	case <-secondDone:
	case <-time.After(300 * time.Millisecond):
	}
	release()

	require.NoError(t, <-first)
	<-secondDone
	require.NoError(t, secondErr)
	stored, err := srv.Db.GetUserByID(user.ID)
	require.NoError(t, err)
	ident := k.identity(models.FormatNullableString(stored.KratosID))
	require.NotNil(t, ident)
	assert.Equal(t, "active", ident["state"])
	assert.Equal(t, "calisio", ident["traits"].(map[string]any)["username"])
}

// Startup lists every Kratos identity. The log may say how many were found,
// never who they are.
func TestFindKratosIdentitiesLogsCountNotAccountDetails(t *testing.T) {
	srv, k, _ := newKratosServer(t)
	k.addIdentity(orphanID, "calisio")
	k.addIdentity("e1111111-1111-2222-3333-444444444444", "second.user")
	k.mu.Lock()
	k.ids[orphanID]["traits"].(map[string]any)["email"] = "secret@example.org"
	k.mu.Unlock()

	oldHooks := logrus.StandardLogger().ReplaceHooks(make(logrus.LevelHooks))
	defer logrus.StandardLogger().ReplaceHooks(oldHooks)
	hook := logtest.NewGlobal()

	identities, err := srv.handleFindKratosIdentities(context.Background())
	require.NoError(t, err)
	require.Len(t, identities, 2)

	var messages []string
	for _, e := range hook.AllEntries() {
		line, err := e.String()
		require.NoError(t, err)
		messages = append(messages, line)
		for _, secret := range []string{"calisio", "second.user", "secret@example.org", orphanID} {
			assert.NotContains(t, line, secret, "log line leaks account details")
		}
	}
	assert.Contains(t, strings.Join(messages, "\n"), "found 2 identities in kratos")
}
