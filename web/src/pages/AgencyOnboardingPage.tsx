import { useState } from 'react';
import { Box } from '@mui/material';
import OnboardingDashboard from '../components/onboarding/OnboardingDashboard';
import OnboardingDetail from '../components/onboarding/OnboardingDetail';

/**
 * Agency Onboarding — 7 phases
 *
 * ใช้ route เดิม /onboarding (ไม่เพิ่ม/ไม่ลบเมนู) สลับระหว่าง dashboard กับหน้ารายละเอียด
 * ด้วย state ภายในหน้า
 */
export default function AgencyOnboardingPage() {
  const [agencyId, setAgencyId] = useState<string | null>(null);

  return (
    <Box>
      {agencyId
        ? <OnboardingDetail agencyId={agencyId} onBack={() => setAgencyId(null)} />
        : <OnboardingDashboard onOpen={setAgencyId} />}
    </Box>
  );
}
