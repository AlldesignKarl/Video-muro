# Guion de la voz en off. Cada linea: (id, texto, pausa_antes_en_segundos)
LINES = [
    ("hook1", "¿Por qué un muro de contención no se cae?", 0.45),
    ("hook2", "Te lo explico en un minuto.", 0.15),
    ("casa", "Tienes una casa, y justo al lado, un talud de tierra.", 0.55),
    ("muro", "Para que no se te venga encima, construyes un muro.", 0.30),
    ("empuje", "Pero la tierra empuja de lado, y empuja más fuerte cuanto más profundo.", 0.80),
    ("empuje2", "A esto se le llama: empuje del terreno.", 0.25),
    ("vuelco", "Y tu muro se rompe... y se vuelca.", 0.45),
    ("zapata", "Así que le agregas una nueva pieza: la zapata.", 1.50),
    ("partes", "La parte de adelante se llama puntera, y la de atrás, talón.", 0.25),
    ("peso", "La tierra que queda encima del talón pesa, y ese peso funciona como contrapeso: sujeta el muro y evita que se vuelque.", 0.40),
    ("grieta", "Pero con tanta fuerza, la pantalla, que es la parte vertical, se dobla y se agrieta.", 0.65),
    ("acero", "Por eso se arma por dentro con varillas de acero.", 0.45),
    ("desliza", "Aun así, el empuje puede deslizar todo el muro hacia tu casa.", 0.70),
    ("dentellon", "Para frenarlo, se le pone un dentellón: una llave de concreto que se clava en el suelo.", 0.70),
    ("lluvia", "Y cuando llueve, el agua se acumula detrás del muro, y la presión casi se duplica.", 0.90),
    ("lloraderos", "La solución: una capa de grava, y unos tubos llamados lloraderos, o barbacanas, que dejan salir el agua y alivian la presión.", 0.60),
    ("resumen", "Resumen: zapata, talón, acero, dentellón y lloraderos.", 0.90),
    ("final", "Y así es como un muro de contención aguanta.", 0.30),
    ("cta", "Guárdalo para tu próxima obra.", 0.25),
]
TAIL = 1.6  # segundos despues de la ultima linea
