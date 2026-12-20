-- CI用: ファイル登録とノートブックのアップロードが、ログイン済みユーザーだけに
-- 許されていることを確かめる。
--
-- 本番の Supabase は anon / authenticated に public スキーマと storage.objects への
-- 権限を既定で付けている。その状態でも RLS で anon が止まることを見たいので、
-- ここでは本番と同じ GRANT を付けてから確認する（shim はあえて付けていない）。

\set ON_ERROR_STOP on
SET client_min_messages = NOTICE;

GRANT SELECT, INSERT ON public.files    TO anon;
GRANT SELECT, INSERT ON storage.objects TO anon, authenticated;

INSERT INTO storage.buckets (id, name, public)
VALUES ('notebooks', 'notebooks', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.videos (youtube_id, title, category)
VALUES ('citestciteU', 'CI用の動画（アップロード）', 'その他')
ON CONFLICT (youtube_id) DO NOTHING;

-- ── anon は追加もアップロードもできない ──
SET ROLE anon;

DO $$ BEGIN
  BEGIN
    INSERT INTO public.files (name, storage_path) VALUES ('anon.pdf', 'anon/anon.pdf');
    RAISE EXCEPTION 'FAIL anon が files に追加できてしまう';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok   anon は files に追加できない';
  END;
END $$;

DO $$ BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id, name) VALUES ('notebooks', 'anon/anon.pdf');
    RAISE EXCEPTION 'FAIL anon が notebooks にアップロードできてしまう';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok   anon は notebooks にアップロードできない';
  END;
END $$;

RESET ROLE;

-- ── authenticated は AddVideoModal / VideoDetailModal と同じ操作ができる ──
SET ROLE authenticated;

INSERT INTO storage.objects (bucket_id, name) VALUES ('notebooks', 'ci/ci.pdf');
INSERT INTO public.files (video_id, name, file_type, storage_path)
SELECT id, 'ci.pdf', 'pdf', 'ci/ci.pdf' FROM public.videos WHERE youtube_id = 'citestciteU';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.files WHERE storage_path = 'ci/ci.pdf') THEN
    RAISE NOTICE 'ok   authenticated はファイルを追加できる';
  ELSE
    RAISE EXCEPTION 'FAIL authenticated がファイルを追加できない';
  END IF;
END $$;

RESET ROLE;

-- 後片付け
DELETE FROM storage.objects WHERE bucket_id = 'notebooks' AND name = 'ci/ci.pdf';
DELETE FROM public.videos WHERE youtube_id = 'citestciteU';
REVOKE SELECT, INSERT ON public.files    FROM anon;
REVOKE SELECT, INSERT ON storage.objects FROM anon, authenticated;
