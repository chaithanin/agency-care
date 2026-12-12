# Dashboard KPI definitions

All "today" boundaries are Bangkok time (UTC+7). Timestamp columns use the real Bangkok-day instants;
`@db.Date` columns use the Bangkok calendar date.

| Tile | Definition | Scope filter (Team/Seller) | Date range |
|---|---|---|---|
| New Lead Registered | `customer_leads` created in range, `data_scope <> legacy` | owner ∈ scoped employees | From/To |
| Holding | `bookings` with (status `holding_reservation` & sub_status `holding`) or status `holding`, **not soft-deleted** | `sale_id` ∈ scoped users | none (live) |
| Total Salespeople Activity | today's `visit_checkins` + `call_history` + `office_visits` (not deleted) | employee / sale(s) | today only (live) |
| Daily Activity Compliance | per active sales/closer employee: plans today ≥ target | scoped employees | today (live) |
| Plan vs Actual | `visit_plans` since Sunday of this week: planned / done-success / cancelled+non-success outcome | employee | this week (live) |
| Total Assigned Agencies | distinct agencies with an active assignment | scoped employees | live |
| Total Active Agencies | agencies with status `active` | **never filtered** | live |
| Seller Performance x/y | y = plans in range excluding cancelled/rescheduled/postponed; x = done with a report | per seller | From/To |

Why figures differ between views: choosing a Team or Seller scopes every tile except Total Active Agencies
(the dashboard now shows a notice when a filter is on); Holding / Activity / Compliance / Plan vs Actual are live and
ignore From/To; New Lead and Seller Performance follow From/To.

## Data sources
- **Booking system** → webhook → `booking_events`. Only a change **to/from `Booked`** updates an agency's sold units;
  Holding/Reserved changes are stored as `ignored` and do **not** create rows in `bookings`. Agency Care "Holding"
  therefore counts deals keyed in Agency Care (or imported from Venio/Excel/Mango), not Booking-system holds.
- **Mango** → manual pull (`POST /integrations/mango/sync/*`) or push with `MANGO_SYNC_TOKEN`. There is **no scheduled sync**
  and no stored last-sync time; the dashboard infers it from the newest Mango-sourced row (`GET /dashboard/sync-status`).
