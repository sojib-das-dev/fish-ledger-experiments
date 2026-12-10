export const metadata = { title: 'জনসেবা মৎস্য আড়ৎ' };

export default function RootLayout({ children }) {
  return (
    <html lang="bn" data-browser-demo="" suppressHydrationWarning>
      <head>
        <link rel="stylesheet" href="./style.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
