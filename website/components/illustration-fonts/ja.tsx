'use client';

import { Klee_One } from 'next/font/google';

const font = Klee_One({ weight: '600', preload: false });

export default function Font() {
  return <style>{`:root{--font-paper:${font.style.fontFamily}}`}</style>;
}
