import { useSearchParams } from 'react-router-dom';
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
  const open = (id: string | null) => setParams(id ? { agency: id } : {});

  return (
    <Box>
      {agencyId
        ? <OnboardingDetail key={agencyId} agencyId={agencyId} onBack={() => open(null)} />
        : <OnboardingDashboard onOpen={open} />}
    </Box>
  );
}
