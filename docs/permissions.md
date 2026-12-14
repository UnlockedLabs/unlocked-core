# Developer Guide: Adding a Permission Screen

## How it works

**A screen protects something only when the code checks it.** Adding a row to the database isn't enough. The screen's name is hardcoded, so admins can change who has access but not what the code protects. Add Screen only lists names from contracts that haven't been added yet.

![How a request is checked](architecture/07-permission-check-flow.png)

Programs gets the user's claims from core on every request, so changes take effect without logging in again. In Programs, the login, role, facility and feature checks run **before** this one. Permissions only ever narrow access.

| Part                | Where                                                                                                            | What it does                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Names and rule      | `unlocked-contracts`: `permissions/permissions.go`, `identity/identity.go`                                       | Defines the screen names and `Claims.Can`                                       |
| Groups and switches | `unlocked-core`: `backend/migrations`, `backend/src/database/permissions.go`, `backend/src/handlers/auth.go`     | Stores permissions and adds them to the claims                                  |
| Server check        | The feature's service, such as `unlocked-programs`: `internal/handlers/handlers.go` and `middleware.go`          | Gives every route a screen and action, and refuses requests that aren't allowed |
| Messages            | `unlocked-core`: `frontend/src/types/permissions.ts`, `frontend/src/routes/`, `frontend/src/auth/RouteGuard.tsx` | Shows Not Authorized, notices and error messages                                |

`Claims.Can` returns true when the screen's switch is off, or when the user is a system admin or resident. **Because residents always pass, it can't protect one resident's information from another.** Check that separately.

## Locations and admins

- Every facility is a location: an **institution** (`I`) or an **Admin location** (`A`). Central Office is the only Admin location. Every facility added is an institution, and the type can't be changed in the app.
- Admins at an Admin location, and system admins, see every facility. An institution's admins see only their own.
- Residents, programs and classes belong to institutions only.
- User management belongs to admins at an Admin location and system admins. Only they list, add, edit, reset, deactivate or delete admins, or use User Groups, Group Permissions and Screens. The server refuses everyone else with a 403, whatever their groups give. Institution admins don't get the Admins link or its pages, and still manage their own residents.
- Adding an admin needs **Add** on Admins and at least one group.
- **Edit** on Admins changes any admin within reach, and **Delete** deactivates and deletes them, even an admin with more access.
- **A password reset needs every permission the admin has.** The admin resetting sees the temporary password, so a reset would let them sign in with that admin's access. Admins with more access than the caller have no Reset button, and the server refuses it. System admins can reset anyone they manage.
- No one can give or take away a group with permissions they don't hold themselves, or change their own groups or location. Every admin keeps at least one group.

Three groups come ready-made: **Program Coordinators** (the program screens, Program Costs, Program Insights and Admins), **Central Office Super Users** (every screen) and **Institution Super Users** (every screen but the four user management ones).

### Where user management is checked

| Rule                                         | Where                                                                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Central Office and system admins only        | `centralOfficeOnly` in `server.go` wraps every route in `registerPermissionRoutes`; `checkManageUser` and `checkViewUser` in `user_handler.go` refuse admin targets |
| Who can add which role                       | `canCreateUser` in `user_handler.go`                                                                                                                                |
| Reach: same facility, system admins          | `canManage` in `user_handler.go` and `ManagedUserResolver` in `middleware.go`                                                                                       |
| A reset needs every permission the admin has | `checkResetPassword` in `user_handler.go`; the list's `can_reset` comes from `adminsWithGroups`                                                                     |
| Give or take away only groups you hold       | `checkCanGiveGroups` in `user_handler.go`; `requireHeld` in `permissions_handler.go` for group grants                                                               |

`models.HoldsAll` compares the caller's grants with the target's, screen by screen, **whether a screen is switched on or off**. So an admin in a group with broad View can't be given, reset or changed by someone without that View, even on screens that aren't enforced yet.

### Adding a user management route

- **Group, group permission and screen routes:** add them to `registerPermissionRoutes`. `centralOfficeOnly` then covers them.
- **Routes about one admin account:** use `ManagedUserResolver` and call `checkManageUser` (changes) or `checkViewUser` (reads) in the handler. Both refuse admins outside Central Office.
- **Anything that hands over an account**, like a new way to set or send a password: use `checkResetPassword`, not just `checkManageUser`.
- **Bulk routes:** check every user, and skip or refuse the ones the caller can't act on.
- **Tests:** add the route to `TestOnlyCentralOfficeManagesAdmins`, and to `TestAdminsWithMoreAccess` if it can hand over an account. Both must fail without your check.

## Decide if you need a new screen

**A new page doesn't always need a new screen.** A screen is something admins need to grant separately, and it can cover several pages.

| Situation                                              | What to do                                     |
| ------------------------------------------------------ | ---------------------------------------------- |
| A new page or request for something we already protect | Use the existing screen                        |
| A new tab on an existing page                          | Use the screen for the information in that tab |
| Something admins need to grant separately              | Add a screen                                   |
| A form list that two screens need, such as rooms       | Keep one main screen and consider `OrScreen`   |

For example, the Roster is on Class Details, but it uses **Enrollments**. That lets someone see a class without seeing who's enrolled.

Then choose the action:

| Action | Use it for                               |
| ------ | ---------------------------------------- |
| View   | Opening, listing, searching or exporting |
| Add    | Creating something                       |
| Edit   | Changing something, including its status |
| Delete | Removing something                       |

**Choose by what the request does, not its HTTP method.** Running a report is a `POST`, but it only needs **View**. Undoing a canceled session can be a `DELETE`, but it needs **Edit**.

**A save that both adds and changes records needs both checks.** If one request creates new records and overwrites existing ones, give the route **View** and check each record in the handler: new records need **Add**, and existing ones need **Edit**. Refuse the whole save if any record is missing its permission. Saving attendance works this way (`attendanceSaveDenied` in `events_attendance_handler.go`). If the route only checks Add, people without Edit can change saved records.

All four boxes show for every screen, even if one doesn't control anything. If yours has one like that, say so in its description.

## Add a screen step by step

This example adds a made-up **Certificates** screen to Program Tracking. Use the same name, `program_certificates`, everywhere.

### 1. Contracts: add the name

In `permissions/permissions.go`, add the constant, then add it to `All`. Add it to `TestScreens` in the same place in the list.

```go
Certificates Screen = "program_certificates"
```

**Never change or reuse a name after it's released**, because it's stored in the database. You can change its title and description at any time.

After the new contracts version is released, update it in core's `backend`, `backend/migrations` and `backend/seeder`, and in the feature's service.

### 2. Core: let admins add it

**You don't need a migration to add the screen.** Once core is running the new contracts version, a system admin, or anyone with **Add** on Screens, can add it:

1. Go to **Admins > User Groups > Screens** and click **Add Screen**.
2. Choose the screen. Its name fills in automatically, and you can change it.
3. Add a description and save.

The list comes from `permissions.All`, minus the screens that have already been added. The server checks the choice too, so no one can add a made-up name. If nothing is left to add, the button is disabled. Screens can't be deleted in the app.

A new screen starts **switched off and isn't in any group**, so access doesn't change yet. **Before turning it on, add it to every group that needs it**, including Program Coordinators if its members should keep access. Otherwise, the admins who use it today will lose that access.

**Every admin is in at least one group.** Migration 00083 put every facility admin in Program Coordinators, except anyone a system admin had taken out of it, and Add Admin and Edit Admin require a group. **Before turning a screen on, make sure every group that needs it has it**, or its members will lose access.

### 3. Feature service: protect every route

In Programs, give each route a `Screen` and `Action` in `internal/handlers/handlers.go`:

```go
{Pattern: "GET /api/certificates", Handler: handle(srv.handleListCertificates), Access: admin,
	Features: prog, Screen: permissions.Certificates, Action: permissions.View},
{Pattern: "POST /api/certificates", Handler: handle(srv.handleCreateCertificate), Access: admin,
	Features: prog, Screen: permissions.Certificates, Action: permissions.Add},
```

Keep the role, facility and resident checks too. Programs won't start if a route has a missing or unknown screen or action.

**Core, Programs, Open Content, Learning Record and Provider Platforms check permissions on their routes.** Core wraps a route in `withPermission`, and the others give it a `Screen` and `Action` as above. A new service needs the same kind of check first, including the `403` response. Send the refused `screen` and `action`, because the frontend needs them for its message:

```json
{
  "message": "You don't have permission to do this",
  "data": { "screen": "program_certificates", "action": "add" }
}
```

A new `/api` path also needs to be sent to the right service in `config/dev.nginx.conf` and in the site ingress in `unlocked-platform`.

### 4. Frontend: explain what's refused

Add the words used in messages to `SCREEN_LABELS` in `frontend/src/types/permissions.ts`. They should fit after "You don't have permission to view":

```ts
program_certificates: "certificates";
```

Add the page's permission to its route's `handle`. `RouteGuard` will show Not Authorized if the user doesn't have it:

```tsx
handle: {
    title: 'Certificates',
    permission: {
        screen: 'program_certificates',
        action: 'view'
    } satisfies RoutePermission
}
```

**Every admin page that shows a screen's data needs this**, even if its only API call is a button. Without it, people without access can still open the page and only find out when they click. Exports was missed this way at first.

- **One page for adding and editing:** use a function of the URL's params. See `programs/detail/:program_id?` in `frontend/src/routes/program-routes.tsx`.
- **A tab or card that needs another screen:** check it with `hasPermission`, and show `deniedMessage` instead of an empty list or zero. See `TabSection` in `frontend/src/pages/class-detail/index.tsx`.
- **Loading data:** use the shared SWR fetcher or `API`. Both recognize a refusal and check for permission changes. The shared SWR fetcher also adds it to the notice at the top of the page.
- **Saving:** show `resp.message` when the status is `403`. Don't replace it with a general error.

## Keep information private

**Hiding something on the page doesn't protect it.** Anyone can see the full response in their browser's developer tools. Check permissions on the server, and don't send information the user can't view.

- **Check every field, not just the route.** One response can include information from several screens. For example, a class needs Classes, but its enrollment records also need Enrollments.
- **Send only what's needed.** Sessions send `has_attendance`, and include the records only if the user can view attendance.
- **Check filters too.** Filtering by one person can turn a yes/no answer into private information. That's why using `user_id` to filter sessions needs Attendance View.
- **Protect residents separately.** `Claims.Can` always allows residents, so limit what they get to their own information.
- **Use `OrScreen` only for shared lists or details**, never for changes. First, make sure the response is safe for people with **either** screen.
- **If permissions can't be loaded, refuse the request.** An empty list of switched-on screens would let everyone through.
- **Limit what can be sent in a request.** Copy only the fields a form can change, so a request can't change things like a role, login or record ID.
- **Remove unused fields.** If nothing uses a field anymore, stop sending it.

## Test and release it

### Tests to write

Make sure each security test **fails without your check**. `TestRoutePermissions`, `TestClassEnrollmentRecordsPermission`, `TestSessionAttendancePermission` and `TestSaveAttendancePermission` in Programs are good examples.

| Case                                         | Expected result                                      |
| -------------------------------------------- | ---------------------------------------------------- |
| Switch off                                   | Works as before                                      |
| Switch on, screen not in any of their groups | `403`                                                |
| View only                                    | Viewing works, but changes are refused               |
| Only Add, Edit or Delete ticked              | View and that action work; the other two are refused |
| Permission on a different screen             | Refused, unless the route uses `OrScreen`            |
| System admin                                 | Not limited by groups                                |
| Resident                                     | Gets only their own information                      |
| Private fields in a shared response          | Left out without permission                          |

In the browser, also check messages, direct links, permission changes while someone is logged in, and phone size.

### Release order

1. Merge and release **contracts**.
2. Update core and the feature's service to that version.
3. Deploy the **service** before core's frontend if the frontend needs its new responses. If they can't go out in that order, make sure the frontend works with both versions of the service.
4. Deploy **core**. The new screen will then show in **Add Screen**.
5. At each site, **add the screen**, add it to the right groups and check everyone's groups. **Then turn it on.** If there's a problem, you can turn it off again. Turning it off removes the limits for that screen, so don't leave it off if it's protecting private information.

### Pull request checklist

- [ ] The name matches in contracts, the service and the frontend.
- [ ] The screen shows in Add Screen, then starts switched off and isn't in any group.
- [ ] Every route has the right screen and action, based on what it does.
- [ ] Role, facility and resident checks are still there.
- [ ] Every field and filter in the response has been checked for private information.
- [ ] Pages, tabs, cards and saves show a clear message when they're refused.
- [ ] Tests cover the cases above, including the switch being off.
- [ ] Linters, tests and race checks pass.
- [ ] The PR gives the release order and says which groups need the new screen.
- [ ] The testing guide includes the new screen.
