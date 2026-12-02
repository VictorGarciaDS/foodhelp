import type { ReactNode } from 'react';
import { BookmarkRegular, CalendarRegular, GridRegular, PersonRegular, ShoppingBagRegular } from '@fluentui/react-icons';

export type SectionAccent = 'semana' | 'recetas' | 'alimentos' | 'personas' | 'compras';

export type Section = {
  path: string;
  label: string;
  accent: SectionAccent;
  shape: string;
  icon: ReactNode;
  image?: string;
};

export const sections: Section[] = [
  { path: '/semana', label: 'Semana', accent: 'semana', shape: '▲', icon: <CalendarRegular />, image: '/images/recipes/bowl-de-pollo-con-arroz-integral-brocoli-y-zanahoria-253021f5.jpg' },
  { path: '/recipes', label: 'Recetas', accent: 'recetas', shape: '◆', icon: <BookmarkRegular />, image: '/images/recipes/albondigas-e5b2b89d.jpg' },
  { path: '/foods', label: 'Alimentos', accent: 'alimentos', shape: '●', icon: <GridRegular />, image: '/images/foods/manzana-9824c4d2.jpg' },
  { path: '/people', label: 'Personas', accent: 'personas', shape: '■', icon: <PersonRegular /> },
  { path: '/shopping', label: 'Compras', accent: 'compras', shape: '★', icon: <ShoppingBagRegular />, image: '/images/foods/tomate-50770ec2.jpg' },
];
