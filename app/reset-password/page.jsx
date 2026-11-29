import ResetPasswordForm from './ResetPasswordForm';

/**
 * The token comes off the query string here, on the server, and goes to the
 * form as a prop. That keeps the client component free of useSearchParams,
 * which would otherwise need a Suspense boundary and could trip the build.
 */

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Set a new password | Mode Events',
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage({ searchParams }) {
  return <ResetPasswordForm token={searchParams?.token || ''} />;
}
