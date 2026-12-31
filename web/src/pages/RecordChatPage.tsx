import { useState } from 'react';
import { Link as RouterLink, Navigate, useParams } from 'react-router-dom';
import { Box, Button, Stack, Typography } from '@mui/material';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import RecordChat, { type ChatRecordType, type RecordChatData } from '../components/RecordChat';

const TYPES: readonly string[] = ['visit_plan', 'office_visit', 'task', 'agency_onboarding', 'marketing_content'];

/**
 * One chat on a page of its own (2026-12-08). Notifications land here for an office visit, which has no page,
 * and for somebody who was tagged on a record they may not open: they get the conversation, not the record.
 */
export default function RecordChatPage() {
  const { type = '', id = '' } = useParams();
  const [data, setData] = useState<RecordChatData | null>(null);
  if (!TYPES.includes(type) || !id) return <Navigate to="/" replace />;
  const record = data?.record.id === id ? data.record : null;
  return (
    <Box sx={{ maxWidth: 820, mx: 'auto' }}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start" justifyContent="space-between" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h5" component="h1" fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>{record?.title ?? 'Chat'}</Typography>
          {record && <Typography variant="body1" color="text.secondary">{record.subtitle}</Typography>}
        </Box>
        {record?.link && (
          <Button component={RouterLink} to={record.link} variant="outlined" startIcon={<OpenInNewRoundedIcon />}>
            {type === 'task' ? 'Open the task' : type === 'agency_onboarding' ? 'Open the onboarding' : type === 'marketing_content' ? 'Open the content item' : 'Open the activity'}
          </Button>
        )}
      </Stack>
      <RecordChat type={type as ChatRecordType} id={id} maxHeight={560} onLoaded={setData} />
    </Box>
  );
}
