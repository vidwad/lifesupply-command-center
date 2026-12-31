-- Starting a Product Studio project again with a new photograph
-- (January 4, 2027 UTC in the migration order; product owner's instruction of
-- December 31, 2026). Additive: one new enum value and one nullable column,
-- nothing existing changes.
--
-- When the photograph a project was researched from turns out to be the wrong
-- product, the project can be started again. Its photographs and generated
-- drafts are not deleted: they take the kind "superseded", which research,
-- generation, review and publishing never read, and stay on record as what
-- the earlier drafts were made from. A superseded draft that was published is
-- still found by the publish step, so the new image for its slot replaces it
-- on the store.
--
-- startedAgainAt records when the project was last started again. Until the
-- main listing is published to after it, nothing of the project's is copied
-- to a linked listing on another store, so content made from the wrong
-- photograph cannot reach that store unapproved.

-- AlterEnum
ALTER TYPE "ProductStudioAssetKind" ADD VALUE 'superseded';

-- AlterTable
ALTER TABLE "product_studio_projects" ADD COLUMN "startedAgainAt" TIMESTAMP(3);
