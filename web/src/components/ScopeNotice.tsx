import { Alert } from '@mui/material';

/**
 * Says that a report is showing only the reader's own records, and what to check if that is wrong.
 *
 * The sibling of {@link TruncatedNotice}. That one explains a row cap; this one explains a
 * permission scope. Both exist for the same reason: the restriction is correct, and a screen that
 * applies it without saying so is indistinguishable from a screen with no data.
 *
 * The last sentence is the part that earns this component. The scope is decided by `User.role`,
 * which is a DIFFERENT field from `Employee.position` and set on a different form — so a team
 * lead can be a closer everywhere the product talks about them (the deal shows their name, the
 * notifications reach them) and still be scoped to `self` here, with nothing on screen to
 * suggest why. Naming the field turns a blank table into something the reader can act on
 * without needing anyone to read the source.
 *
 * Severity is `info`, not `warning`: nothing has gone wrong. The reader is seeing exactly what
 * their account allows, which is a fact about the account and not a fault in the report.
 */
export default function ScopeNotice({ what }: { what: string }) {
  return (
    <Alert severity="info" sx={{ mb: 2 }}>
      <b>Showing only your own {what}</b> — and your team&apos;s, if you are set as a team&apos;s leader.{' '}
      Managers see everyone&apos;s. If you lead a team and this looks too narrow, ask an admin to set
      you as its <b>leader</b> on the Team page — that is a separate field from your Position and
      your Role, and it is what decides whose {what} you can see here.
    </Alert>
  );
}
