import type { cloudWhatsapp } from './cloud.ts';
import type { whatsappService } from './service.ts';

type Shared = 'status' | 'state' | 'connect' | 'disconnect' | 'stop' | 'pause' | 'continue' | 'remove' | 'first' | 'settings' | 'enqueue' | 'sendTest' | 'sendNow' | 'reply';
/** What the pages ask of WhatsApp, whichever side holds the connection. */
export type whatsappCloudShape = Pick<ReturnType<typeof whatsappService> | ReturnType<typeof cloudWhatsapp>, Shared>;
