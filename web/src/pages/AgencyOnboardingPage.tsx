import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Box } from '@mui/material';
import OnboardingDashboard from '../components/onboarding/OnboardingDashboard';
import OnboardingDetail from '../components/onboarding/OnboardingDetail';

/**
 * Agency Onboarding — 7 phases
 *
 * ใช้ route เดิม /onboarding (ไม่เพิ่ม/ไม่ลบเมนู) สลับระหว่าง dashboard กับหน้ารายละเอียด
 *
 * The onboarding open is in the address, `/onboarding?agency=<id>` (2026-12-10): the links of the
 * notifications, the reminders, a task and the Agency Matrix open that onboarding, and Back returns
 * to the list. `#chat` on the link opens its chat.
 */
export default function AgencyOnboardingPage() {
  const [params, setParams] = useSearchParams();
  const agencyId = params.get('agency');
  const location = useLocation();
  const navigate = useNavigate();
  // An onboarding opened from the list says so, and its Back is then the browser's Back: the list as
  // it was left, its filters and scroll (2026-12-24). Opened from a link (a notification, a task),
  // Back opens the list. The list and an onboarding share one path, so the step behind alone cannot
  // tell them apart: it may be another agency's onboarding.
  const open = (id: string | null) => setParams(id ? { agency: id } : {}, id ? { state: { fromList: true } } : undefined);
  const backToList = () => ((location.state as { fromList?: boolean } | null)?.fromList ? navigate(-1) : open(null));

  return (
    <Box>
      {agencyId
        ? <OnboardingDetail key={agencyId} agencyId={agencyId} onBack={backToList} />
        : <OnboardingDashboard onOpen={open} />}
    </Box>
  );
}
