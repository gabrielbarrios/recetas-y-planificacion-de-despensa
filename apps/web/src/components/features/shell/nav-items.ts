import { CircleUserRound, CookingPot, House, Search, ShoppingBasket } from 'lucide-react';
import type { NavItem } from '@/components/ui';

/** Main navigation, in the order fixed by docs/USER_FLOWS.md §1. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Home', icon: House },
  { href: '/recetas/', label: 'Recetas', icon: CookingPot },
  { href: '/despensa/', label: 'Despensa', icon: ShoppingBasket },
  { href: '/buscar/', label: 'Buscar', icon: Search },
  { href: '/cuenta/', label: 'Cuenta', icon: CircleUserRound },
];
