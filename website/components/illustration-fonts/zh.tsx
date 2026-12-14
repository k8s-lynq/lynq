'use client';

import { LXGW_WenKai_TC } from 'next/font/google';

const font = LXGW_WenKai_TC({ weight: '700', preload: false });

export default function Font() {
  return <style>{`:root{--font-paper:${font.style.fontFamily}}`}</style>;
}
