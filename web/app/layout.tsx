import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'mcp-blackbox',
  description: 'Forensic trace capture for MCP servers',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">{children}</body>
    </html>
  );
}
