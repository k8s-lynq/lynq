'use client';

import { Gaegu } from 'next/font/google';

const font = Gaegu({ weight: '700', preload: false });

export default function Font() {
  return <style>{`:root{--font-paper:${font.style.fontFamily}}`}</style>;
}
