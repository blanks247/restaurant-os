export default function AdminHomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-6 py-12">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
          ISOLATED SUPER ADMIN CONSOLE
        </div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">
          RestaurantOS Platform Operations
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Dedicated administrative plane for tenant provisioning, subscription plans,
          platform health, and audit logs. Strictly isolated from tenant business data.
        </p>
        <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Super Admin authentication and tenant management endpoints are scheduled
          for Phase 7. No mock metrics are displayed.
        </div>
      </div>
    </main>
  );
}
