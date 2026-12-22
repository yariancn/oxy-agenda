/** Houston / Shenandoah esta deshabilitada: ya no se agendan citas en linea. */
export default function BookingUS() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 text-center text-slate-600">
      <div className="max-w-md space-y-3">
        <h1 className="text-xl font-semibold text-slate-800">Online booking is closed</h1>
        <p>
          OxyHyperbaric online booking in Shenandoah, Texas is no longer available.
          Thank you for your trust.
        </p>
        <p className="text-sm text-slate-500">
          La agenda en linea de Houston ya no esta disponible.
        </p>
      </div>
    </div>
  );
}
