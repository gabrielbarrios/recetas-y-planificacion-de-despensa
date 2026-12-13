import type { Metadata } from 'next';
import { AccountScreen } from '@/components/features/account/account-screen';

export const metadata: Metadata = { title: 'Cuenta' };

export default function AccountPage() {
  return <AccountScreen />;
}
