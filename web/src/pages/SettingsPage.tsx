import { useAuth } from '../auth/AuthContext';
import { Link } from 'react-router-dom';
import {
  Box,
  Typography,
  Grid,
  Paper,
  Stack,
} from '@mui/material';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded';
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import PersonOffRoundedIcon from '@mui/icons-material/PersonOffRounded';
import VisibilityOffRoundedIcon from '@mui/icons-material/VisibilityOffRounded';
import SyncProblemRoundedIcon from '@mui/icons-material/SyncProblemRounded';
import PriceCheckRoundedIcon from '@mui/icons-material/PriceCheckRounded';
import LabelRoundedIcon from '@mui/icons-material/LabelRounded';
import DevicesOtherRoundedIcon from '@mui/icons-material/DevicesOtherRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded';
import LeaderboardRoundedIcon from '@mui/icons-material/LeaderboardRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import RouteRoundedIcon from '@mui/icons-material/RouteRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import { ADMIN_ROLES, can } from '../auth/roleAccess';

interface SettingsCard {
  icon: React.ReactNode;
  iconBg: string;
  title: string;
  desc: string;
  href: string;
}

function SettingCard({ icon, iconBg, title, desc, href }: SettingsCard) {
  return (
    <Paper
      component={Link}
      to={href}
      elevation={2}
      sx={{
        borderRadius: 3,
        p: 2.5,
        cursor: 'pointer',
        transition: 'all 0.2s',
        textDecoration: 'none',
        display: 'block',
        '&:hover': {
          transform: 'translateY(-2px)',
          boxShadow: 6,
        },
      }}
    >
      <Stack direction="row" alignItems="center" spacing={2}>
        <Box
          sx={{
            width: 48,
            height: 48,
            borderRadius: 2.5,
            bgcolor: iconBg,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            color: '#fff',
          }}
        >
          {icon}
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body1" fontWeight={700} noWrap>
            {title}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.4 }}>
            {desc}
          </Typography>
        </Box>
      </Stack>
    </Paper>
  );
}

export default function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = can(user, ADMIN_ROLES);
  // Connecting Zoho or Meta is for administrators only (owner, 2026-11-30): the API refuses a
  // manager there now that RolesGuard has no manager bypass, so the cards are not offered either.
  const isSystemAdmin = can(user, ['admin', 'super_admin']);
  const isCloser = can(user, ['closer']);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1.5} mb={0.5}>
        <SettingsRoundedIcon sx={{ fontSize: 30, color: 'text.secondary' }} />
        <Typography variant="h5" fontWeight={700}>
          Settings
        </Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={4}>
        System configuration and management
      </Typography>

      {/* GROUP 1: Team & Users */}
      {isAdmin && (
        <Box mb={4}>
          <Typography variant="overline" color="text.secondary" mb={1.5} display="block">
            Team &amp; Users
          </Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<GroupsRoundedIcon />}
                iconBg="#1976d2"
                title="Employees & Users"
                desc="Profile, position, login, role and password — all in one place"
                href="/employees"
              />
            </Grid>
          </Grid>
        </Box>
      )}

      {/* GROUP: Integrations */}
      {isAdmin && (
        <Box mb={4}>
          <Typography variant="overline" color="text.secondary" mb={1.5} display="block">
            Integrations
          </Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<CampaignRoundedIcon />}
                iconBg="#1877F2"
                title="Social Media Connections"
                desc="Connect Facebook, Instagram, TikTok & X accounts for publishing"
                href="/settings/integrations/social"
              />
            </Grid>
            {/* Zoho CRM, read-only (2026-11-26) — the token stays encrypted on the server */}
            {isSystemAdmin && <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<LinkRoundedIcon />}
                iconBg="#e42527"
                title="Zoho CRM"
                desc="Connect Zoho CRM read-only and test it; nothing is imported from here"
                href="/settings/integrations/zoho"
              />
            </Grid>}
            {/* Meta, read-only (2026-11-26) — the system-user token stays encrypted on the server */}
            {isSystemAdmin && <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<LinkRoundedIcon />}
                iconBg="#0866FF"
                title="Meta (Facebook, Instagram, WhatsApp)"
                desc="Save the system-user token and choose which ad accounts and Pages Agency Care reads"
                href="/settings/integrations/meta"
              />
            </Grid>}
            {/* LINE accounts (2026-12-10): the official accounts whose chats come into the Unified Inbox */}
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<LinkRoundedIcon />}
                iconBg="#06C755"
                title="LINE accounts"
                desc="Connect the LINE official accounts of each section and building to the Unified Inbox"
                href="/settings/integrations/line"
              />
            </Grid>
            {/* Imported sales carry the seller as text. When the name matches nobody, the money
                sits in the sales report under nobody until an administrator maps it here. */}
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<SwapHorizRoundedIcon />}
                iconBg="#00897b"
                title="Imported seller names"
                desc="Map seller names from Venio or a spreadsheet to our own people"
                href="/settings/seller-mapping"
              />
            </Grid>
            {/* A seller who leaves takes their open deals out of sight: the Team page lists active
                staff, so those deals are in nobody's figures and no overdue count. */}
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<PersonOffRoundedIcon />}
                iconBg="#b26a00"
                title="Deals of people who have left"
                desc="Hand open deals from a seller who has gone to somebody who is still here"
                href="/deals/departed"
              />
            </Grid>
            {/* The board hides imported history, switched-off stages and anything before its start
                date — so a real open deal can exist with nobody able to see it anywhere. */}
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<VisibilityOffRoundedIcon />}
                iconBg="#5e35b1"
                title="Deals the board does not show"
                desc="Open deals drawn nowhere, and the one case you can put back on the board"
                href="/deals/hidden"
              />
            </Grid>

            {/* An agency change that runs out of attempts is parked rather than dropped. That was
                written to the table and read nowhere - no endpoint, no screen, no way to send it
                again - so a change that never reached CTN sat there silently. This is the view. */}
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<SyncProblemRoundedIcon />}
                iconBg="#d84315"
                title="CTN Delivery"
                desc="Agency changes that gave up reaching CTN Booking, and the button to send them again"
                href="/ctn-delivery"
              />
            </Grid>

            {/* Booking posts every unit sale, and the selling agency's units and score follow from
                it. When the agency name matches nobody here the event was parked and the sale was
                credited to no agency at all - with a full repair path on the server that no screen
                ever called. */}
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<PriceCheckRoundedIcon />}
                iconBg="#00695c"
                title="Booking Events"
                desc="Unit sales from Booking that reached no agency, and the button to match them again"
                href="/booking-events"
              />
            </Grid>
          </Grid>
        </Box>
      )}

      {/* GROUP: Shared vocabulary */}
      {isAdmin && (
        <Box mb={4}>
          <Typography variant="overline" color="text.secondary" mb={1.5} display="block">
            Shared Lists
          </Typography>
          <Grid container spacing={2}>
            {/* Leads and deals each carried their own untracked tag array, so the same tag existed
                under several spellings, nobody could pick a colour and the lead form suggested
                nothing. This is the one list both read. */}
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<LabelRoundedIcon />}
                iconBg="#3949ab"
                title="Tags"
                desc="The one tag list leads and deals share, with colours and what each is used on"
                href="/settings/tags"
              />
            </Grid>
          </Grid>
        </Box>
      )}

      {/* GROUP 2: Master Data */}
      {(isAdmin || isCloser) && (
        <Box mb={4}>
          <Typography variant="overline" color="text.secondary" mb={1.5} display="block">
            Master Data
          </Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<Inventory2RoundedIcon />}
                iconBg="#388e3c"
                title="Products"
                desc="Product list for recording sales"
                href="/products"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<CampaignRoundedIcon />}
                iconBg="#f57c00"
                title="POSM Materials"
                desc="Point-of-sale marketing materials library"
                href="/posm"
              />
            </Grid>
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<DevicesOtherRoundedIcon />}
                iconBg="#00796b"
                title="Devices"
                desc="Track display models and devices"
                href="/models"
              />
            </Grid>
          </Grid>
        </Box>
      )}

      {/* GROUP 3: Planning Tools */}
      <Box mb={4}>
        <Typography variant="overline" color="text.secondary" mb={1.5} display="block">
          Planning Tools
        </Typography>
        <Grid container spacing={2}>
          {isAdmin && (
            <Grid item xs={12} sm={6} md={4}>
              <SettingCard
                icon={<FactCheckRoundedIcon />}
                iconBg="#0891b2"
                title="Daily Planning Compliance"
                desc="Min activities/day, escalation times, and alerts"
                href="/daily-compliance-settings"
              />
            </Grid>
          )}
          <Grid item xs={12} sm={6} md={4}>
            <SettingCard
              icon={<CalendarMonthRoundedIcon />}
              iconBg="#d32f2f"
              title="Calendar"
              desc="Monthly visit calendar"
              href="/calendar"
            />
          </Grid>
          <Grid item xs={12} sm={6} md={4}>
            <SettingCard
              icon={<ScheduleRoundedIcon />}
              iconBg="#303f9f"
              title="Schedule"
              desc="Team targets, coverage, and office plan"
              href="/scheduling"
            />
          </Grid>
          <Grid item xs={12} sm={6} md={4}>
            <SettingCard
              icon={<LeaderboardRoundedIcon />}
              iconBg="#f9a825"
              title="Sales Performance"
              desc="Individual performance dashboard"
              href="/seller-performance"
            />
          </Grid>
          <Grid item xs={12} sm={6} md={4}>
            <SettingCard
              icon={<AccountTreeRoundedIcon />}
              iconBg="#0097a7"
              title="Pipeline"
              desc="Agency pipeline overview"
              href="/pipeline"
            />
          </Grid>
          <Grid item xs={12} sm={6} md={4}>
            <SettingCard
              icon={<RouteRoundedIcon />}
              iconBg="#616161"
              title="Visit Route"
              desc="Optimized daily visit routes"
              href="/route"
            />
          </Grid>
        </Grid>
      </Box>
    </Box>
  );
}
