"""Add the offer packages slider to the home page, once.

    manage.py add_package_slider [--position N]

Inserts a `package_slider` section (default: after the first section, usually
the hero) into the home page and publishes it as a new page version. Does
nothing if the home page already has one. Refuses when the home page has
unpublished draft edits, so it never publishes someone's work in progress;
add the section from the page editor instead in that case. The slider hides
itself while no package is published, so adding it early is harmless.
"""

import uuid

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.cms import services
from apps.cms.models import Page
from apps.cms.sections import clean_sections

SECTION = {
    "type": "package_slider",
    "hidden": False,
    "data": {
        "heading": "Offer packages",
        "intro": "Courses and exams together, at one price.",
        "source": "slider",
        "packages": [],
        "autoplay": True,
        "interval": 6,
    },
}


class Command(BaseCommand):
    help = "Add the offer packages slider to the home page (once)."

    def add_arguments(self, parser):
        parser.add_argument("--position", type=int, default=1, help="Index to insert at (default 1: after the hero).")

    @transaction.atomic
    def handle(self, *args, position, **options):
        page = Page.objects.select_for_update().filter(is_home=True).first()
        if page is None:
            raise CommandError("There is no home page.")
        if any(s.get("type") == "package_slider" for s in page.sections or []):
            self.stdout.write("The home page already has a package slider. Nothing to do.")
            return
        published = page.published_version
        if published is not None and not services._snapshot_matches(published, page):
            raise CommandError(
                "The home page has unpublished edits. Add the “Offer packages slider” section in the page editor."
            )
        sections = list(page.sections or [])
        sections.insert(max(0, min(position, len(sections))), {"id": uuid.uuid4().hex[:12], **SECTION})
        cleaned = clean_sections(sections)
        services.update_page(page, data={"sections": cleaned}, actor=None, note="Added the offer packages slider")
        if published is not None:
            services.publish_page(page, actor=None)
        self.stdout.write(self.style.SUCCESS(f"Added the package slider at position {position}."))
