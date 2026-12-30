CREATE UNIQUE INDEX IF NOT EXISTS desk_files_by_site ON desk_files(site,id);
CREATE TABLE IF NOT EXISTS desk_quote_images (
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  kind TEXT NOT NULL CHECK(kind IN ('deal','quote')),
  target INTEGER NOT NULL CHECK(target>0),
  file_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('image/jpeg','image/png','image/webp')),
  created TEXT NOT NULL,
  PRIMARY KEY(site,kind,target,file_id),
  FOREIGN KEY(site,file_id) REFERENCES desk_files(site,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS desk_quote_images_by_file ON desk_quote_images(site,file_id);
