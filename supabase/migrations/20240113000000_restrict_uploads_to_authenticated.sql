-- files テーブルへの追加と notebooks バケットへのアップロードを、ログイン済みユーザーに限る。
--
-- init.sql の "Public insert files" / "Public upload notebooks" は対象ロールを指定して
-- いないため anon にも効く。公開用キーはブラウザに配っている前提のキーなので、
-- ログインしていない第三者でもファイル登録とストレージへのアップロードができてしまう。
-- アプリはログイン必須で、画面からの追加はすべて authenticated で行われる。
DROP POLICY IF EXISTS "Public insert files" ON public.files;
DROP POLICY IF EXISTS "Authenticated insert files" ON public.files;
CREATE POLICY "Authenticated insert files" ON public.files
  FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "Public upload notebooks" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated upload notebooks" ON storage.objects;
CREATE POLICY "Authenticated upload notebooks" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'notebooks');
