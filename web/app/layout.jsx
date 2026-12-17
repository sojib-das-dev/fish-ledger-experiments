export const metadata = { title: 'জনসেবা মৎস্য আড়ৎ' };

export default function RootLayout({ children }) {
  return (
    <html lang="bn" data-browser-demo={process.env.FISH_LEDGER_NEXT_ACCOUNTS === '1' ? undefined : ''} suppressHydrationWarning>
      <head>
        <link rel="stylesheet" href="./style.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
