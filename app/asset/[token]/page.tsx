import type { Metadata } from 'next';
import { AssetQrLandingPage } from '@/components/AssetQrLandingPage';

export const metadata: Metadata = {
  title: 'Asset Verification • UrbanGaon Internal Inventory',
  description: 'Verified company asset details scanned via UrbanGaon QR Asset Tag.',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AssetScanPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <AssetQrLandingPage token={token} />;
}
