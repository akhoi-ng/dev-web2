-- CreateEnum
CREATE TYPE "room_type" AS ENUM ('direct', 'group');

-- CreateEnum
CREATE TYPE "attachment_kind" AS ENUM ('image', 'file');

-- CreateEnum
CREATE TYPE "attachment_status" AS ENUM ('unattached', 'attached');

-- CreateTable
CREATE TABLE "profiles" (
    "id" VARCHAR(64) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "role" VARCHAR(60) NOT NULL,
    "avatar_url" TEXT NOT NULL,
    "accent_color" VARCHAR(7) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rooms" (
    "id" VARCHAR(64) NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "type" "room_type" NOT NULL,
    "avatar_url" TEXT NOT NULL,
    "subtitle" VARCHAR(120) NOT NULL,
    "seeded" BOOLEAN NOT NULL DEFAULT false,
    "created_by" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_members" (
    "room_id" VARCHAR(64) NOT NULL,
    "profile_id" VARCHAR(64) NOT NULL,

    CONSTRAINT "room_members_pkey" PRIMARY KEY ("room_id","profile_id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" SERIAL NOT NULL,
    "room_id" VARCHAR(64) NOT NULL,
    "client_message_id" UUID NOT NULL,
    "sender_id" VARCHAR(64) NOT NULL,
    "sender_name" VARCHAR(60) NOT NULL,
    "sender_avatar" TEXT NOT NULL,
    "sender_device_hash" CHAR(64),
    "content_format" VARCHAR(16) NOT NULL,
    "content_version" INTEGER NOT NULL,
    "content_body" TEXT NOT NULL,
    "plain_text" TEXT NOT NULL,
    "attachment_count" INTEGER NOT NULL DEFAULT 0,
    "reply_to_id" INTEGER,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "kind" "attachment_kind" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "original_name" VARCHAR(140) NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "status" "attachment_status" NOT NULL DEFAULT 'unattached',
    "message_id" INTEGER,
    "caption" VARCHAR(300),
    "position" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attached_at" TIMESTAMPTZ(3),

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reactions" (
    "message_id" INTEGER NOT NULL,
    "profile_id" VARCHAR(64) NOT NULL,
    "emoji" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reactions_pkey" PRIMARY KEY ("message_id","profile_id","emoji")
);

-- CreateIndex
CREATE UNIQUE INDEX "messages_client_message_id_key" ON "messages"("client_message_id");

-- CreateIndex
CREATE INDEX "messages_room_id_id_idx" ON "messages"("room_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_storage_key_key" ON "attachments"("storage_key");

-- CreateIndex
CREATE INDEX "attachments_status_created_at_idx" ON "attachments"("status", "created_at");

-- CreateIndex
CREATE INDEX "attachments_message_id_idx" ON "attachments"("message_id");

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_to_id_fkey" FOREIGN KEY ("reply_to_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Ràng buộc bổ sung (Prisma không khai báo được) -----------------------------------------------

-- Tin rỗng hoàn toàn bị chặn ở tầng DB (server đã kiểm tra trước khi ghi). Tin đã thu hồi được rỗng.
ALTER TABLE "messages" ADD CONSTRAINT "messages_not_empty"
  CHECK ("deleted_at" IS NOT NULL OR "content_body" <> '' OR "attachment_count" > 0);

-- Trạng thái tệp phải khớp với việc đã gắn vào tin hay chưa
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_status_matches_message"
  CHECK (("status" = 'attached') = ("message_id" IS NOT NULL));

-- Tối đa MỘT ảnh trong mỗi tin nhắn (tệp khác không giới hạn bởi index này)
CREATE UNIQUE INDEX "attachments_one_image_per_message" ON "attachments"("message_id") WHERE "kind" = 'image';
