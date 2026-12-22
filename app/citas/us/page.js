import { redirect } from 'next/navigation';

/** Houston / Shenandoah esta deshabilitada: la consulta publica de citas vive solo en /citas/mx. */
export default function CitasUS() {
  redirect('/citas/mx');
}
