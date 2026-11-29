import { Controller, Get, Injectable, NotFoundException, Param, Res } from '@nestjs/common';
import type { ImageInput, ImageRef } from '@myagent/protocol';
import { randomUUID } from 'node:crypto';
import { MemoryRepository } from '../memory/memory-repository.service.js';

// 대화에 첨부된 이미지를 서버 메모리에 보관합니다. (교재 17장의 확장)
//
// 교재는 화면 기록(ChatStore)에 Base64 글자를 그대로 담습니다. 우리는 iPad·iPhone도 붙고,
// 새로 연결한 기기는 hello에 대한 답으로 기록 전체(chat.history)를 받으므로, 거기에 수 MB짜리 글자가 끼면 무거워집니다.
// 그래서 원본은 여기 두고, 화면 기록에는 id만 남깁니다. 화면은 <img src="/images/{id}">로 HTTP를 통해 받아 갑니다.
// Model에게 보내는 대화 기록(Conversation)에는 Base64 원본이 그대로 들어갑니다(API가 요구하는 모양).

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const; // Claude가 받는 형식은 이 넷뿐
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 교재와 같은 5MB
export const MAX_IMAGES = 4; //                    메시지 하나에 붙일 수 있는 수(교재는 1장)

@Injectable()
export class ImageStore {
  private readonly images = new Map<string, { mediaType: string; data: Buffer }>();
  // 메모리 캐시. 원본은 memory.db의 images 표에도 저장해서 서버를 다시 켜도 말풍선의 그림이 깨지지 않는다

  constructor(private readonly repo: MemoryRepository) {}

  validate(images: unknown): ImageInput[] | string {
    // 클라이언트가 보낸 이미지를 검사합니다. 문제가 있으면 이유를 돌려줍니다(서버 권위: 화면의 검사를 믿지 않는다).
    if (images === undefined) return [];
    if (!Array.isArray(images)) return 'images는 배열이어야 합니다.';
    if (images.length > MAX_IMAGES) return `이미지는 한 번에 ${MAX_IMAGES}장까지입니다.`;
    for (const img of images as Partial<ImageInput>[]) {
      if (!img || typeof img.data !== 'string' || !(IMAGE_TYPES as readonly string[]).includes(img.mediaType ?? ''))
        return 'PNG, JPEG, GIF, WebP 이미지만 보낼 수 있습니다.';
      if (Buffer.byteLength(img.data, 'base64') > MAX_IMAGE_BYTES) return '이미지 하나는 5MB 이하여야 합니다.';
    }
    return images as ImageInput[];
  }

  save(images: ImageInput[]): ImageRef[] {
    return images.map((img) => {
      const id = randomUUID();
      const data = Buffer.from(img.data, 'base64');
      this.images.set(id, { mediaType: img.mediaType, data });
      this.repo.saveImage(id, img.mediaType, data);
      return { id, mediaType: img.mediaType };
    });
  }

  get(id: string) {
    // 메모리에 없으면(서버를 다시 켠 뒤) DB에서 읽어 캐시한다
    let img = this.images.get(id);
    if (!img) {
      img = this.repo.loadImage(id);
      if (img) this.images.set(id, img);
    }
    return img;
  }

  base64(id: string): string | undefined {
    // 대화 기록을 되살릴 때 Model에게 다시 보낼 Base64(Image Block)
    return this.get(id)?.data.toString('base64');
  }

  clear(): void {
    // /clear 때 메모리 캐시만 비웁니다. DB의 원본은 남긴다(지난 구간 기록이 가리키므로).
    this.images.clear();
  }
}

@Controller('images')
export class ImageController {
  constructor(private readonly store: ImageStore) {}

  @Get(':id')
  get(@Param('id') id: string, @Res() res: { type: (t: string) => { send: (b: Buffer) => void }; setHeader: (k: string, v: string) => void }) {
    const img = this.store.get(id);
    if (!img) throw new NotFoundException();
    res.setHeader('Cache-Control', 'private, max-age=86400'); // id마다 내용이 바뀌지 않으므로 오래 캐시해도 된다
    res.type(img.mediaType).send(img.data);
  }
}
