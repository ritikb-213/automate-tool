import './globals.scss';

export const metadata = { title: 'TaskFixer — fix your code with Claude', description: 'Open a project folder, chat with Claude and approve fixes.', icons: { icon: 'data:,' } };
export const viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
