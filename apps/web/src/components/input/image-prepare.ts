import type { ImageInput } from '@myagent/protocol'

// 첨부 이미지를 보내기 좋은 모양으로 바꿉니다. (교재 17.2절 ImagePicker의 검사 + 우리 쪽 줄이기)
//
// Claude는 긴 변이 1568px보다 큰 이미지를 그 크기로 줄여서 읽습니다. 그러니 브라우저에서 미리 줄여 보내면
// 화질 손해 없이 전송량이 줄고, WebSocket 메시지 크기 한도에도 걸리지 않습니다.
// (교재는 SignalR 메시지 한도를 피하려고 Stream으로 받았습니다. 우리는 줄여서 보내는 쪽을 골랐습니다.)

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] // Claude가 받는 형식
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 줄인 뒤에도 이보다 크면 거절(서버와 같은 값)
export const MAX_IMAGES = 4
const MAX_EDGE = 1568
const KEEP_BELOW_BYTES = 1_500_000 // 이보다 작고 크기도 작으면 원본 그대로(GIF 움직임도 지킨다)

export interface PendingImage extends ImageInput {
  previewUrl: string // 입력창 미리보기용 data URL
  name: string
}

export async function prepareImage(file: File): Promise<PendingImage> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error(`${file.name}: PNG, JPEG, GIF, WebP만 보낼 수 있어요.`)

  const bitmap = await createImageBitmap(file)
  const longEdge = Math.max(bitmap.width, bitmap.height)
  let blob: Blob = file
  if (longEdge > MAX_EDGE || file.size > KEEP_BELOW_BYTES) {
    // 긴 변을 1568px로 맞추고 JPEG로 다시 저장한다(투명 배경 PNG면 PNG 유지).
    const scale = Math.min(1, MAX_EDGE / longEdge)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('이미지를 줄이지 못했어요.'))), type, 0.88),
    )
  }
  bitmap.close()
  if (blob.size > MAX_IMAGE_BYTES) throw new Error(`${file.name}: 너무 커요(${(blob.size / 1024 / 1024).toFixed(1)}MB). 5MB 이하로 줄여 주세요.`)

  const previewUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
  // data:image/png;base64,iVBOR… → 쉼표 뒤가 Base64 본문
  return { mediaType: blob.type || file.type, data: previewUrl.slice(previewUrl.indexOf(',') + 1), previewUrl, name: file.name }
}
