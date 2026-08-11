import { Chip } from '@mui/material';

// Shared platform metadata for the Social Media UI.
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

export const STATUS_COLOR: Record<string, 'default' | 'info' | 'warning' | 'success' | 'error'> = {
  draft: 'default', scheduled: 'info', processing: 'warning', partially_published: 'warning',
  published: 'success', failed: 'error', cancelled: 'default',
  pending: 'default', retrying: 'warning', success: 'success',
};

export function statusLabel(s: string): string {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
