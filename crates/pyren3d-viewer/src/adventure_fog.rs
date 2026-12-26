use pyren3d_terrain::aventure_atlas::{Atlas, Book};

/// R8 mask for exploration.wgsl. Walked cells take precedence over sightings.
pub(crate) fn write_mask(pixels: &mut [u8], atlas: &Atlas, book: &Book, position: [f64; 2]) {
    pixels.fill(0);
    for &id in &book.charted {
        if let Some(pixel) = pixels.get_mut(id as usize) {
            *pixel = 128;
        }
    }
    for id in book.explored_cells(atlas, position) {
        if let Some(pixel) = pixels.get_mut(id as usize) {
            *pixel = 255;
        }
    }
}

#[test]
fn sightings_survive_reload_without_extending_the_walk() {
    let mut atlas = Atlas::default();
    atlas.cells_wide = 9;
    atlas.cells_high = 1;
    let mut book = Book::default();
    let p = atlas.center(4);
    book.survey(&atlas, p, 300., |_| Some(0.));
    let mut pixels = [0; 9];
    write_mask(&mut pixels, &atlas, &book, p);
    assert_eq!(pixels, [0, 128, 128, 128, 255, 128, 128, 128, 0]);
    assert!(book.current.cells.is_empty() && book.current.arrivals.is_empty());

    book.current.cells.insert(4);
    let saved = serde_json::to_string(&book).unwrap();
    let book: Book = serde_json::from_str(&saved).unwrap();
    let here = atlas.center(5);
    write_mask(&mut pixels, &atlas, &book, here);
    assert_eq!(pixels, [0, 128, 128, 128, 255, 255, 128, 128, 0]);
    assert_eq!(
        book.explored_cells(&atlas, here).collect::<Vec<_>>(),
        [5, 4]
    );

    let old: Book = serde_json::from_str(r#"{"history":[{"cells":[2]}]}"#).unwrap();
    write_mask(&mut pixels, &atlas, &old, here);
    assert_eq!(pixels, [0, 0, 255, 0, 0, 255, 0, 0, 0]);
}
