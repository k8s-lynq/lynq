'use client';

import { Patrick_Hand } from 'next/font/google';

const font = Patrick_Hand({ weight: '400', preload: false });

export default function Font() {
  return <style>{`:root{--font-paper:${font.style.fontFamily}}`}</style>;
}
