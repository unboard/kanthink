import { CanvasStudio } from '@/components/print/canvas/CanvasStudio'

export const metadata = { title: 'Canvas · Print studio' }

export default function PrintCanvasPage() {
  return (
    <div className="fixed inset-0 flex flex-col">
      <CanvasStudio />
    </div>
  )
}
