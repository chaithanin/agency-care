import { Chip } from '@mui/material';

// Shared platform metadata for the Social Media UI.
// Post / target status chips use the app-wide map: statusColor / statusLabel from utils/status.
export type Platform = 'facebook' | 'instagram' | 'tiktok' | 'x';
export const PLATFORMS: Platform[] = ['facebook', 'instagram', 'tiktok', 'x'];

export const PLATFORM_META: Record<Platform, { label: string; color: string; emoji: string }> = {
  facebook: { label: 'Facebook', color: '#1877F2', emoji: '📘' },
  instagram: { label: 'Instagram', color: '#E4405F', emoji: '📸' },
  tiktok: { label: 'TikTok', color: '#000000', emoji: '🎵' },
  x: { label: 'X', color: '#111111', emoji: '𝕏' },
};

export function PlatformChip({ platform, size = 'small' }: { platform: Platform; size?: 'small' | 'medium' }) {
  const m = PLATFORM_META[platform];
  return <Chip size={size} label={`${m.emoji} ${m.label}`} sx={{ bgcolor: m.color, color: '#fff', fontWeight: 600 }} />;
}
